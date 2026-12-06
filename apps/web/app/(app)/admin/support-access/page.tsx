"use client";

/**
 * PHASE 12B C10 — Support Access and Break-Glass (RESTRICTED PLATFORM STAFF).
 *
 * These are internal staff capabilities, NOT ordinary Organization-admin
 * features, so this surface lives under the existing `/admin/*` internal shell:
 * `apps/web/app/(app)/admin/layout.tsx` gates every page beneath it with the
 * canonical `platform.admin` route gate (PLATFORM_ADMIN capability +
 * PLATFORM_ADMIN active space). The backend is the authoritative boundary — the
 * support/break-glass routes require platform-staff status resolved from
 * persistence and return a flat 404 to a customer admin, so this page can
 * never be the thing that grants access.
 *
 * OA-13 (2026-12-06) — WHAT CHANGED HERE, AND WHY.
 *
 *   1. The customer's approval is the customer's. This page used to take the
 *      user id of a customer administrator, typed by the operator, and record
 *      the grant as approved by them. It now SENDS A REQUEST: scope, reason and
 *      duration. An owner or administrator of that customer approves or denies
 *      it in their own session, and nothing is disclosed until they do.
 *
 *   2. "Enter support context" is gone. It minted a token that no request ever
 *      carried, while the copy said later requests were scoped by it. A grant
 *      gives no access to a customer's workspace at all; what it does is stated
 *      on the page (`WhatAGrantPermits`), and it does that from the moment it
 *      is active, with nothing to enter.
 *
 *   3. The emergency start (no customer in the loop) stays, in its own section
 *      and under its own name. It is never shown as an approval.
 *
 * Break-glass below is a different capability and is unchanged.
 */

import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { useCallback, useEffect, useState } from "react";

import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { PageShell, PageHeader, PageSection } from "../../../../components/ui/PageShell";
import { Card } from "../../../../components/ui/Card";
import { Button } from "../../../../components/ui/Button";
import { Badge } from "../../../../components/ui/Badge";
import { DataTable, type DataTableColumn } from "../../../../components/ui/DataTable";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { FilterBar } from "../../../../components/ui/FilterBar";
import { StatusBadge } from "../../../../components/ui/StatusBadge";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../components/identity-security/StepUpModal";
import { HeldEmergencyGrantsPanel } from "../../../../components/identity-security/HeldEmergencyGrantsPanel";
import { apiFetch } from "../../../../lib/api";
import { formatUserDateTime } from "../../../../lib/date";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { useTeamId, useTenantGuard } from "../../../../lib/platform-context";
import { ResultCount } from "../../../../components/ui/ResultCount";
import {
  EMERGENCY_SUPPORT_DEFAULT_MINUTES,
  EMERGENCY_SUPPORT_DURATION_OPTIONS,
  EMERGENCY_SUPPORT_POLICY,
  SUPPORT_ACCESS_DURATION_OPTIONS,
  SUPPORT_GRANT_PERMITS,
  SUPPORT_GRANT_DOES_NOT_PERMIT,
  formatSupportDuration,
} from "../../../../lib/support-access/supportAccessCopy";

// ---------------------------------------------------------------------------
// Server projections (secret-free by construction — see the route file).
// ---------------------------------------------------------------------------

type SupportGrant = {
  id: string;
  supportUserId: string;
  organizationId: string;
  organizationName?: string | null;
  teamId: string | null;
  workspaceName?: string | null;
  reason: string;
  accessLevel: string;
  status: string;
  /** PENDING | ACTIVE | DENIED | WITHDRAWN | REVOKED | EXPIRED, with the clock applied. */
  effectiveStatus?: string;
  approvedByUserId: string | null;
  /** CUSTOMER_APPROVED | EMERGENCY_NO_APPROVER | null (recorded before requests existed). */
  approvalBasis?: string | null;
  approvedAtUtc?: string | null;
  emergencyReason?: string | null;
  requestedAtUtc?: string | null;
  requestedDurationSeconds?: number | null;
  requestExpiresAtUtc?: string | null;
  endedBySide?: string | null;
  /** W5 — the second administrator's co-signature an emergency start was made under. */
  escalationId?: string | null;
  /** W5 — a containment step still owes an audit row the sweep has not appended. */
  auditPending?: boolean;
  startedAtUtc: string;
  expiresAtUtc: string;
  revokedAtUtc: string | null;
  expired: boolean;
};

/**
 * What the server says happened to the customer's notices. W5: `sent`,
 * `retrying` and `undeliverable` come from the delivery rows themselves (older
 * APIs omit them). A notice is information for the customer, never approval.
 */
type SupportNotice = {
  approvers: number;
  enqueued: number;
  failed: boolean;
  sent?: number;
  retrying?: number;
  undeliverable?: number;
  /** Recorded but not sent: email notifications are switched off on this deployment. */
  switchedOff?: number;
};

type EmergencyGrant = {
  id: string;
  organizationId: string;
  emergencyUserId: string;
  grantedRole: string;
  reason: string;
  status: string;
  requestedByUserId: string;
  stepUpProofRecorded: boolean;
  startedAtUtc: string;
  expiresAtUtc: string;
  revokedAtUtc: string | null;
  revokedByUserId: string | null;
  expired: boolean;
};

type SurfaceFailure = { kind: "denied" | "error"; message: string };

/**
 * A platform-staff denial on this surface is a flat 404 by design (a customer
 * admin must not learn the support surface exists), so 403 and 404 collapse to
 * the same operator-facing state.
 */
/**
 * OA-13 — refusals that say why. They arrive as 403/409 with their own code,
 * and were shown as "This surface requires platform-staff access": an operator
 * who tried the emergency start on a personal account was told they were not
 * staff. Only a refusal WITHOUT one of these codes is the staff gate.
 */
const SUPPORT_REFUSAL_COPY: Record<string, string> = {
  SUPPORT_ACCESS_ACCOUNT_HOLDER_APPROVAL_REQUIRED:
    "A personal account cannot be entered by the emergency start: only its holder can allow support access. Send them a request instead.",
  SUPPORT_REQUEST_ALREADY_PENDING:
    "A request for this customer and scope is already waiting for the customer. Withdraw it to ask for different terms.",
  SUPPORT_REQUEST_NOT_PENDING: "This request has already been answered or has lapsed. Nothing was changed.",
  SUPPORT_ACCESS_SCOPE_INVALID:
    "That organization does not exist, or the workspace does not belong to it. Check both ids.",
  SUPPORT_ACCESS_DURATION_INVALID: "Choose a duration between 15 minutes and 8 hours.",
  SUPPORT_REASON_REQUIRED: "The recorded reason needs at least 8 characters.",
  // W5 (PRA-C-02) — the emergency policy's refusals.
  SUPPORT_ACCESS_EMERGENCY_ORGANIZATION_LIMIT:
    "An emergency grant over this customer is already live. Use it, or revoke it before starting another.",
  SUPPORT_ACCESS_EMERGENCY_OPERATOR_LIMIT:
    "You already hold two live emergency grants. Revoke one before starting another.",
  SUPPORT_ACCESS_EMERGENCY_RATE_LIMITED:
    "The emergency start limit for the last 24 hours is reached. Send the customer a request to approve instead.",
  SUPPORT_ACCESS_EMERGENCY_COOLDOWN:
    "The customer revoked support access or denied a request in the last 24 hours. An emergency start now needs a second platform administrator's co-signature: ask one to co-sign below, then enter the co-signature id.",
  SUPPORT_ACCESS_ESCALATION_INVALID:
    "That co-signature is not valid for you and this customer, has been used, or has lapsed (they last 15 minutes).",
  SUPPORT_ACCESS_ESCALATION_SELF: "A co-signature is a second administrator's. You cannot co-sign your own emergency start.",
  SUPPORT_ACCESS_ESCALATION_OPERATOR_INVALID: "That operator is not platform staff.",
  SUPPORT_ACCESS_LEVEL_UNSUPPORTED: "An emergency start without the customer is read-only.",
};

function classifyFailure(err: unknown, fallback: string): SurfaceFailure {
  const e = err as { statusCode?: number; code?: string };
  const refusal = e?.code ? SUPPORT_REFUSAL_COPY[e.code] : undefined;
  if (refusal) return { kind: "error", message: refusal };
  if (e?.statusCode === 403 || e?.statusCode === 404) {
    return {
      kind: "denied",
      message:
        "This surface requires platform-staff access. Your account does not hold it in the current context.",
    };
  }
  return {
    kind: "error",
    message: toSafeUserError(err, { message: fallback }).message,
  };
}

/** The break-glass table opens on live grants. */
const SUPPORT_DEFAULT_STATUS = "ACTIVE";
/**
 * The support table opens on everything: a request that is waiting for the
 * customer, or one they denied, is exactly what the operator came back to see.
 */
const SUPPORT_GRANTS_DEFAULT_STATUS = "";

const STATUS_FILTERS = [
  { value: "ACTIVE", label: "Active" },
  { value: "", label: "All statuses" },
  { value: "REVOKED", label: "Revoked" },
  { value: "EXPIRED", label: "Expired" },
] as const;

const SUPPORT_STATUS_FILTERS = [
  { value: "", label: "All statuses" },
  { value: "PENDING", label: "Waiting for the customer" },
  { value: "ACTIVE", label: "Active" },
  { value: "DENIED", label: "Denied by the customer" },
  { value: "WITHDRAWN", label: "Withdrawn" },
  { value: "REVOKED", label: "Revoked" },
  { value: "EXPIRED", label: "Expired" },
] as const;

/** How a grant came to exist, in words. Never "approved" unless the customer approved. */
function approvalBasisLabel(g: SupportGrant): string {
  const status = g.effectiveStatus ?? g.status;
  if (g.approvalBasis === "CUSTOMER_APPROVED") {
    return `Approved by the customer${g.approvedAtUtc ? ` on ${formatUserDateTime(g.approvedAtUtc)}` : ""}`;
  }
  if (g.approvalBasis === "EMERGENCY_NO_APPROVER") {
    return g.escalationId
      ? "Emergency start, no customer approval, co-signed by a second administrator"
      : "Emergency start, no customer approval";
  }
  if (status === "PENDING") return "Not approved yet";
  if (status === "DENIED") return "Denied by the customer";
  if (status === "WITHDRAWN") return "Withdrawn before the customer answered";
  if (g.requestedAtUtc) return "Never approved";
  return g.approvedByUserId
    ? "Recorded before customer approval existed: the approver was stated by staff"
    : "Recorded before customer approval existed";
}

/**
 * W5 (PRA-C-04) — what happened to the customer's notices, in words that never
 * claim more than the delivery rows say. `kind` picks the sentence for the
 * thing that is recorded either way: a request on the customer's page, an
 * emergency start on the customer's audit trail and page.
 */
function noticeSentence(n: SupportNotice | null | undefined, kind: "request" | "emergency" = "request"): string {
  if (!n) return "";
  const recorded =
    kind === "emergency"
      ? " The start is on the customer's audit trail and their support access page either way."
      : " The request is still shown on their support access page.";
  if (n.failed) {
    return ` The email notice to the customer could not be written.${recorded}`;
  }
  if (n.approvers === 0) {
    return ` This customer has no active owner or administrator to send a notice to.${recorded}`;
  }
  const people = `${n.approvers} owner${n.approvers === 1 ? "" : "s"} and administrator${n.approvers === 1 ? "" : "s"}`;
  if (typeof n.sent !== "number") {
    return ` A notice was queued for ${n.enqueued} of ${people}.`;
  }
  // "Accepted", not "delivered": the provider's acceptance is all that is known.
  const parts = [`${n.sent} accepted by the email provider`];
  if ((n.retrying ?? 0) > 0) parts.push(`${n.retrying} not yet accepted and being retried`);
  if ((n.undeliverable ?? 0) > 0) parts.push(`${n.undeliverable} could not be delivered`);
  const off = n.switchedOff ?? 0;
  if (off > 0) parts.push(`${off} not sent because email notifications are switched off here`);
  const missing = n.approvers - n.enqueued - off;
  return ` Notices to ${people}: ${parts.join(", ")}${missing > 0 ? `; ${missing} have no email address on file` : ""}.${(n.sent ?? 0) < n.approvers ? recorded : ""}`;
}

export default function SupportAccessPage() {
  // The /admin/* layout applies the canonical `platform.admin` gate, but the
  // CR0 freeze baseline requires every (app) page to carry its own
  // <PageRouteGate> or a documented exemption — a layout gate is not visible to
  // that guard, and relying on it alone means a future move of this file out of
  // /admin/* would silently drop the gate. `platform.support_access` is the
  // route id registered for this page (PLATFORM_ADMIN capability +
  // PLATFORM_ADMIN active space), so this is the same gate stated explicitly.
  return (
    <PageRouteGate routeId="platform.support_access">
      <Shell />
    </PageRouteGate>
  );
}

function Shell() {
  const teamId = useTeamId();
  const { stamp, isStale } = useTenantGuard();
  const { confirm } = useConfirmAction();
  const stepUp = useStepUpAction({ teamId });

  // Support grants
  const [supportGrants, setSupportGrants] = useState<SupportGrant[] | null>(null);
  // Kept separate from the rows: `total` is a server count over the same
  // filter, `limit` the cap the request actually sent.
  const [supportGrantsTotal, setSupportGrantsTotal] = useState<number | null>(
    null,
  );
  const [supportGrantsLimit, setSupportGrantsLimit] = useState<number | null>(
    null,
  );
  const [supportFailure, setSupportFailure] = useState<SurfaceFailure | null>(null);
  const [supportStatus, setSupportStatus] = useState<string>(SUPPORT_GRANTS_DEFAULT_STATUS);
  const [showAllActors, setShowAllActors] = useState(false);

  // Break-glass grants
  const [emergencyGrants, setEmergencyGrants] = useState<EmergencyGrant[] | null>(
    null,
  );
  const [emergencyFailure, setEmergencyFailure] = useState<SurfaceFailure | null>(
    null,
  );
  const [emergencyStatus, setEmergencyStatus] = useState<string>(SUPPORT_DEFAULT_STATUS);

  const [mutating, setMutating] = useState(false);
  const [mutationFailure, setMutationFailure] = useState<SurfaceFailure | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);

  // The customer and the reason are shared by the three actions on the form
  // card: a request, an emergency start, and break-glass.
  const [mintOrgId, setMintOrgId] = useState("");
  const [mintReason, setMintReason] = useState("");
  // OA-13 — the request states its scope and its duration; the customer
  // approves exactly those.
  const [requestWorkspaceId, setRequestWorkspaceId] = useState("");
  const [requestDurationMinutes, setRequestDurationMinutes] = useState("60");
  /**
   * OWN-2 / OA-13 — THE EMERGENCY START'S RECORDED REASON.
   *
   * Requiring the customer blocks support during a customer-side outage, which
   * is when support is most needed, so a start without them exists. It is
   * bounded: read-only, a reason of substance written beside the missing
   * approval on both trails, the customer told at once and able to revoke.
   */
  const [mintApprovalException, setMintApprovalException] = useState("");
  // W5 (PRA-C-02) — the emergency window (default 2 h, at most 4 h) and, during
  // the cool-down after a customer revocation or denial, a second
  // administrator's co-signature.
  const [emergencyDurationMinutes, setEmergencyDurationMinutes] = useState(String(EMERGENCY_SUPPORT_DEFAULT_MINUTES));
  const [emergencyEscalationId, setEmergencyEscalationId] = useState("");
  const [cosignOrgId, setCosignOrgId] = useState("");
  const [cosignOperatorId, setCosignOperatorId] = useState("");
  const [cosignReason, setCosignReason] = useState("");
  const [emergencyUserId, setEmergencyUserId] = useState("");
  const [emergencyRole, setEmergencyRole] = useState("EMERGENCY_READ_ONLY");

  /**
   * WHY THE CONTROLS ARE REFUSING, IN WORDS.
   *
   * They act over a CUSTOMER's data — the place an operator most needs to be
   * told rather than left guessing which field is short. The conditions are
   * the same ones the `disabled` props evaluate; this only names them.
   */
  const missingShared =
    !mintOrgId.trim()
      ? "Enter the customer organization this access is over."
      : mintReason.trim().length < 8
        ? "The recorded reason needs at least 8 characters."
        : null;
  const requestBlockedReason = mutating
    ? "A request is in flight."
    : missingShared;
  const emergencyStartBlockedReason = mutating
    ? "A request is in flight."
    : (missingShared ??
      (mintApprovalException.trim().length < 8
        ? "State why no customer owner or administrator could be reached (at least 8 characters)."
        : null));
  const breakGlassBlockedReason = mutating
    ? "A grant request is in flight."
    : (missingShared ??
      (!emergencyUserId.trim()
        ? "Enter the identity that will hold emergency access."
        : null));

  const loadSupportGrants = useCallback(async () => {
    const captured = stamp();
    setSupportGrants(null);
    setSupportFailure(null);
    const params = new URLSearchParams();
    if (supportStatus) params.set("status", supportStatus);
    if (showAllActors) params.set("mine", "false");
    const qs = params.toString();
    try {
      const res: { grants: SupportGrant[]; total?: number; limit?: number } =
        await apiFetch(
        `/v1/support-access/grants${qs ? `?${qs}` : ""}`,
        { method: "GET" },
      );
      if (isStale(captured)) return;
      setSupportGrants(res.grants ?? []);
      setSupportGrantsTotal(res.total ?? null);
      setSupportGrantsLimit(res.limit ?? null);
    } catch (err) {
      if (isStale(captured)) return;
      setSupportGrants([]);
      setSupportFailure(
        classifyFailure(err, "Unable to load support-access grants."),
      );
    }
  }, [supportStatus, showAllActors, stamp, isStale]);

  const loadEmergencyGrants = useCallback(async () => {
    const captured = stamp();
    setEmergencyGrants(null);
    setEmergencyFailure(null);
    const params = new URLSearchParams();
    if (emergencyStatus) params.set("status", emergencyStatus);
    const qs = params.toString();
    try {
      const res: { grants: EmergencyGrant[] } = await apiFetch(
        `/v1/break-glass/grants${qs ? `?${qs}` : ""}`,
        { method: "GET" },
      );
      if (isStale(captured)) return;
      setEmergencyGrants(res.grants ?? []);
    } catch (err) {
      if (isStale(captured)) return;
      setEmergencyGrants([]);
      setEmergencyFailure(
        classifyFailure(err, "Unable to load break-glass grants."),
      );
    }
  }, [emergencyStatus, stamp, isStale]);

  useEffect(() => {
    void loadSupportGrants();
  }, [loadSupportGrants]);

  useEffect(() => {
    void loadEmergencyGrants();
  }, [loadEmergencyGrants]);

  const revokeSupport = useCallback(
    async (grant: SupportGrant) => {
      if (!teamId) return;
      const confirmed = await confirm({
        title: "Revoke support access?",
        description:
          "The grant stops disclosing anything on your very next request. The row is retained for audit, and the customer sees the revocation on their own trail.",
        confirmLabel: "Revoke grant",
        tone: "danger",
        testId: "support-access-revoke",
      });
      if (!confirmed) return;
      setMutating(true);
      setMutationFailure(null);
      setNotice(null);
      try {
        await apiFetch("/v1/support-access/revoke", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ teamId, grantId: grant.id }),
        });
        setNotice("Support grant revoked.");
        await loadSupportGrants();
      } catch (err) {
        setMutationFailure(classifyFailure(err, "Could not revoke the grant."));
      } finally {
        setMutating(false);
      }
    },
    [teamId, confirm, loadSupportGrants],
  );

  /** Withdraw a request the customer has not answered. */
  const withdrawRequest = useCallback(
    async (grant: SupportGrant) => {
      const confirmed = await confirm({
        title: "Withdraw this request?",
        description:
          "The customer can no longer approve it. To ask for a different scope or duration, withdraw this request and send a new one: an approval is only ever of the exact request that was shown.",
        confirmLabel: "Withdraw request",
        tone: "warning",
        testId: "support-access-withdraw",
      });
      if (!confirmed) return;
      setMutating(true);
      setMutationFailure(null);
      setNotice(null);
      try {
        await apiFetch(`/v1/support-access/requests/${grant.id}/withdraw`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        });
        setNotice("Request withdrawn.");
        await loadSupportGrants();
      } catch (err) {
        setMutationFailure(classifyFailure(err, "Could not withdraw the request."));
      } finally {
        setMutating(false);
      }
    },
    [confirm, loadSupportGrants],
  );

  /**
   * OA-13 — ASK THE CUSTOMER. Nothing is granted by this call: the row is
   * PENDING until an owner or administrator of that customer approves it in
   * their own session.
   */
  const requestSupportAccess = useCallback(async () => {
    if (!teamId) return;
    const confirmed = await confirm({
      title: "Send this request to the customer?",
      description:
        "The customer's owners and administrators are notified and decide it in their own account. Nothing is disclosed to you until one of them approves, and the approval covers exactly this scope and duration.",
      confirmLabel: "Send request",
      tone: "warning",
      testId: "support-access-request",
    });
    if (!confirmed) return;
    setMutating(true);
    setMutationFailure(null);
    setNotice(null);
    try {
      // The route answers a structured 401 STEP_UP_REQUIRED; the canonical
      // path presents the challenge and retries the original request once.
      const res: { notification?: SupportNotice } = await stepUp.runStepUpAction(
        async (headers) =>
          apiFetch("/v1/support-access/requests", {
            method: "POST",
            headers: { "content-type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify({
              teamId,
              organizationId: mintOrgId.trim(),
              scopeTeamId: requestWorkspaceId.trim() || null,
              reason: mintReason.trim(),
              durationMinutes: Number(requestDurationMinutes),
            }),
          }),
        { title: "Send a support access request to the customer" },
      );
      setNotice(`Request sent. It is waiting for the customer.${noticeSentence(res?.notification, "request")}`);
      setMintOrgId("");
      setMintReason("");
      setRequestWorkspaceId("");
      await loadSupportGrants();
    } catch (err) {
      // A cancelled challenge is the operator's own decision: nothing was
      // sent and nothing failed, so nothing is reported.
      if (isStepUpCancel(err)) return;
      setMutationFailure(
        classifyFailure(err, "Could not send the request."),
      );
    } finally {
      setMutating(false);
    }
  }, [
    teamId,
    confirm,
    stepUp,
    mintOrgId,
    mintReason,
    requestWorkspaceId,
    requestDurationMinutes,
    loadSupportGrants,
  ]);

  /** The emergency start: no customer in the loop, and labelled as exactly that. */
  const startEmergencySupportAccess = useCallback(async () => {
    if (!teamId) return;
    const confirmed = await confirm({
      title: "Start support access without the customer's approval?",
      description:
        "This is the emergency path. It is read-only, it is recorded against you with the reason you gave on your trail and the customer's, a notice to the customer's owners and administrators is queued with it (you are told whether it was sent), and any of them can revoke it. It is never shown as approved by the customer.",
      confirmLabel: "Start emergency access",
      tone: "danger",
      testId: "support-access-start",
    });
    if (!confirmed) return;
    setMutating(true);
    setMutationFailure(null);
    setNotice(null);
    try {
      const res: { notification?: SupportNotice } = await stepUp.runStepUpAction(
        async (headers) =>
          apiFetch("/v1/support-access/start", {
            method: "POST",
            headers: { "content-type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify({
              teamId,
              organizationId: mintOrgId.trim(),
              scopeTeamId: requestWorkspaceId.trim() || null,
              reason: mintReason.trim(),
              customerApprovalUnavailableReason: mintApprovalException.trim(),
              durationMinutes: Number(emergencyDurationMinutes),
              escalationId: emergencyEscalationId.trim() || null,
            }),
          }),
        { title: "Start emergency support access" },
      );
      setNotice(`Emergency support access started without customer approval.${noticeSentence(res?.notification, "emergency")}`);
      setMintOrgId("");
      setMintReason("");
      setRequestWorkspaceId("");
      setMintApprovalException("");
      setEmergencyEscalationId("");
      await loadSupportGrants();
    } catch (err) {
      if (isStepUpCancel(err)) return;
      setMutationFailure(
        classifyFailure(err, "Could not start emergency support access."),
      );
    } finally {
      setMutating(false);
    }
  }, [
    teamId,
    confirm,
    stepUp,
    mintOrgId,
    mintReason,
    requestWorkspaceId,
    mintApprovalException,
    emergencyDurationMinutes,
    emergencyEscalationId,
    loadSupportGrants,
  ]);

  /**
   * W5 (PRA-C-02) — CO-SIGN ANOTHER OPERATOR'S EMERGENCY START during the
   * cool-down. Your own step-up, bound to this action and customer; the
   * co-signature is for that operator only, single use, valid 15 minutes.
   */
  const cosignEmergencyStart = useCallback(async () => {
    if (!teamId) return;
    const confirmed = await confirm({
      title: "Co-sign an emergency start?",
      description:
        "The customer recently revoked support access or denied a request. Your co-signature lets the operator you name start ONE read-only emergency grant over this customer within 15 minutes. It is recorded against you with your reason.",
      confirmLabel: "Co-sign",
      tone: "danger",
      testId: "support-access-cosign",
    });
    if (!confirmed) return;
    setMutating(true);
    setMutationFailure(null);
    setNotice(null);
    try {
      const res: { escalation?: { id: string; expiresAtUtc: string } } = await stepUp.runStepUpAction(
        async (headers) =>
          apiFetch("/v1/support-access/emergency/escalations", {
            method: "POST",
            headers: { "content-type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify({
              teamId,
              organizationId: cosignOrgId.trim(),
              operatorUserId: cosignOperatorId.trim(),
              reason: cosignReason.trim(),
            }),
          }),
        { title: "Co-sign an emergency support start" },
      );
      setNotice(
        res?.escalation
          ? `Co-signed. Give the operator this co-signature id: ${res.escalation.id}. It can be used once, until ${formatUserDateTime(res.escalation.expiresAtUtc)}.`
          : "Co-signed.",
      );
      setCosignReason("");
    } catch (err) {
      if (isStepUpCancel(err)) return;
      setMutationFailure(classifyFailure(err, "Could not record the co-signature."));
    } finally {
      setMutating(false);
    }
  }, [teamId, confirm, stepUp, cosignOrgId, cosignOperatorId, cosignReason]);
  const cosignBlockedReason = mutating
    ? "A request is in flight."
    : !cosignOrgId.trim()
      ? "Enter the customer organization."
      : !cosignOperatorId.trim()
        ? "Enter the operator who will start the access."
        : cosignReason.trim().length < 20
          ? "The escalation reason needs at least 20 characters."
          : null;

  const activateBreakGlass = useCallback(async () => {
    if (!teamId) return;
    const confirmed = await confirm({
      title: "Activate break-glass emergency access?",
      description:
        "Emergency access bypasses the ordinary permission model for the named identity. It is recorded against you, and it must be revoked as soon as the incident is contained.",
      confirmLabel: "Activate emergency access",
      tone: "danger",
      testId: "break-glass-activate",
    });
    if (!confirmed) return;
    setMutating(true);
    setMutationFailure(null);
    setNotice(null);
    try {
      /*
        `POST /v1/break-glass/activate` calls
        `requireStepUpForSensitiveAction` and answers a structured 401
        `STEP_UP_REQUIRED`. Routing it through the canonical `runStepUpAction`
        means the challenge is presented and the ORIGINAL request is retried
        once with the verified challenge id. Revoke is deliberately NOT gated —
        that is the containment direction, and the dialog beside it says so.
      */
      await stepUp.runStepUpAction(async (headers) =>
        apiFetch("/v1/break-glass/activate", {
          method: "POST",
          headers: { "content-type": "application/json", ...(headers ?? {}) },
          body: JSON.stringify({
            teamId,
            organizationId: mintOrgId.trim(),
            emergencyUserId: emergencyUserId.trim(),
            reason: mintReason.trim(),
            grantedRole: emergencyRole,
          }),
        }),
      );
      setNotice("Break-glass access activated.");
      setEmergencyUserId("");
      setMintReason("");
      await loadEmergencyGrants();
    } catch (err) {
      // A cancelled challenge is the operator's own decision. Nothing was
      // activated and nothing failed, so nothing is reported.
      if (isStepUpCancel(err)) return;
      setMutationFailure(
        classifyFailure(err, "Could not activate emergency access."),
      );
    } finally {
      setMutating(false);
    }
  }, [
    teamId,
    confirm,
    stepUp,
    mintOrgId,
    emergencyUserId,
    mintReason,
    emergencyRole,
    loadEmergencyGrants,
  ]);
  const revokeEmergency = useCallback(
    async (grant: EmergencyGrant) => {
      if (!teamId) return;
      const confirmed = await confirm({
        title: "Revoke break-glass grant?",
        description:
          "Emergency access is cut immediately. This is the containment direction and is intentionally not gated by a second factor.",
        confirmLabel: "Revoke emergency access",
        tone: "danger",
        testId: "break-glass-revoke",
      });
      if (!confirmed) return;
      setMutating(true);
      setMutationFailure(null);
      setNotice(null);
      try {
        await apiFetch("/v1/break-glass/revoke", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ teamId, grantId: grant.id }),
        });
        setNotice("Break-glass grant revoked.");
        await loadEmergencyGrants();
      } catch (err) {
        setMutationFailure(
          classifyFailure(err, "Could not revoke the emergency grant."),
        );
      } finally {
        setMutating(false);
      }
    },
    [teamId, confirm, loadEmergencyGrants],
  );

  const supportColumns: DataTableColumn<SupportGrant>[] = [
    {
      key: "org",
      header: "Customer",
      render: (g) => (
        <div data-support-grant-row={g.id}>
          {g.organizationName ? <div>{g.organizationName}</div> : null}
          <code>{g.organizationId.slice(0, 8)}…</code>
          {g.teamId ? (
            <div style={muted}>
              Only the workspace {g.workspaceName ?? `${g.teamId.slice(0, 8)}…`}
            </div>
          ) : (
            <div style={muted}>Every workspace of this customer</div>
          )}
        </div>
      ),
    },
    {
      key: "actor",
      header: "Support staff and approval",
      render: (g) => (
        <div>
          <code>{g.supportUserId.slice(0, 8)}…</code>
          <div style={muted} data-support-grant-basis={g.approvalBasis ?? "none"}>
            {approvalBasisLabel(g)}
          </div>
          {g.approvalBasis === "EMERGENCY_NO_APPROVER" && g.emergencyReason ? (
            <div style={muted}>Recorded reason: {g.emergencyReason}</div>
          ) : null}
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (g) => {
        const status = g.effectiveStatus ?? (g.expired ? "EXPIRED" : g.status);
        return (
          <div data-support-grant-status={status}>
            <StatusBadge status={status} />
            {g.revokedAtUtc ? (
              <div style={muted}>
                Revoked {formatUserDateTime(g.revokedAtUtc)}
                {g.endedBySide === "CUSTOMER"
                  ? " by the customer"
                  : g.endedBySide === "OPERATOR"
                    ? " by staff"
                    : ""}
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      key: "window",
      header: "Window",
      render: (g) => {
        const status = g.effectiveStatus ?? g.status;
        const asked = g.requestedDurationSeconds
          ? formatSupportDuration(g.requestedDurationSeconds)
          : null;
        if (status === "PENDING") {
          return (
            <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
              <div>{asked ? `${asked} requested` : "Requested"}</div>
              <div style={muted}>
                The customer can answer until{" "}
                {formatUserDateTime(g.requestExpiresAtUtc ?? g.expiresAtUtc)}
              </div>
            </div>
          );
        }
        if (g.requestedAtUtc && !g.approvalBasis) {
          return (
            <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
              <div>{asked ? `${asked} requested` : "Requested"}</div>
              <div style={muted}>Asked {formatUserDateTime(g.requestedAtUtc)}; never active</div>
            </div>
          );
        }
        return (
          <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
            <div>{formatUserDateTime(g.startedAtUtc)}</div>
            <div style={muted}>until {formatUserDateTime(g.expiresAtUtc)}</div>
          </div>
        );
      },
    },
    { key: "reason", header: "Reason", render: (g) => <span style={{ fontSize: 12 }}>{g.reason}</span> },
  ];

  const emergencyColumns: DataTableColumn<EmergencyGrant>[] = [
    {
      key: "org",
      header: "Organization",
      render: (g) => (
        <code data-break-glass-row={g.id}>{g.organizationId.slice(0, 8)}…</code>
      ),
    },
    {
      key: "identity",
      header: "Emergency identity",
      render: (g) => (
        <div>
          <code>{g.emergencyUserId.slice(0, 8)}…</code>
          <div style={muted}>
            Requested by {g.requestedByUserId.slice(0, 8)}…
          </div>
        </div>
      ),
    },
    {
      key: "role",
      header: "Granted role",
      render: (g) => (
        <Badge tone={g.grantedRole === "EMERGENCY_OPERATOR" ? "risk" : "info"}>
          {g.grantedRole}
        </Badge>
      ),
    },
    {
      key: "proof",
      header: "Strong-auth proof",
      render: (g) =>
        g.stepUpProofRecorded ? (
          <Badge tone="verified" subtle>
            Recorded
          </Badge>
        ) : (
          <Badge tone="risk" subtle>
            Missing
          </Badge>
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (g) => (
        <div>
          <StatusBadge status={g.expired ? "EXPIRED" : g.status} />
          {g.revokedAtUtc ? (
            <div style={muted}>
              Revoked {formatUserDateTime(g.revokedAtUtc)}
              {g.revokedByUserId ? ` by ${g.revokedByUserId.slice(0, 8)}…` : ""}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: "window",
      header: "Window",
      render: (g) => (
        <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
          <div>{formatUserDateTime(g.startedAtUtc)}</div>
          <div style={muted}>until {formatUserDateTime(g.expiresAtUtc)}</div>
        </div>
      ),
    },
    { key: "reason", header: "Reason", render: (g) => <span style={{ fontSize: 12 }}>{g.reason}</span> },
  ];

  return (
    <PageShell
      data-support-access-page
      header={
        <PageHeader
          eyebrow="Platform staff"
          title="Support access and break-glass"
          subtitle="Restricted internal capabilities. Support access is requested here and approved by the customer; every step is recorded on the platform trail and on the customer's own trail."
          contextStrip={
            // 44px hit box; the header keeps its height (admin-console.css).
            <a href="/admin" className="admin-hit-link" style={{ fontSize: 12 }}>← Back to platform administration</a>
          }
          primaryAction={
            <Button
              variant="enterprise"
              data-support-access-refresh
              disabled={mutating}
              onClick={() => {
                void loadSupportGrants();
                void loadEmergencyGrants();
              }}
            >
              Refresh
            </Button>
          }
        />
      }
      >
      {mutationFailure ? (
        <Card
          variant="status"
          tone="risk"
          padding="compact"
          data-support-access-mutation-failure={mutationFailure.kind}
        >
          {mutationFailure.message}
        </Card>
      ) : null}
      {notice ? (
        <Card
          variant="status"
          tone="verified"
          padding="compact"
          data-support-access-notice
        >
          {notice}
        </Card>
      ) : null}

      {/* AUD-0037 — break-glass grants that name THIS staffer as holder, with
          the one action a holder may take. Renders nothing when they hold
          none; the table further down lists every grant on the platform. */}
      <HeldEmergencyGrantsPanel />

      {/* OA-13 — what a grant is. This replaces the "Support context" section
          and its Enter control, which claimed to scope later requests and did
          nothing. */}
      <PageSection title="What an active support grant permits">
        <Card data-support-grant-permits>
          <p style={{ marginTop: 0 }}>
            A grant does one thing, for the staff member it names, from the
            moment it is active until it expires or is revoked. There is
            nothing to enter or switch on.
          </p>
          <ul style={{ margin: "0 0 12px 18px", padding: 0, listStyleType: "disc" }}>
            {SUPPORT_GRANT_PERMITS.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p style={{ margin: "0 0 4px 0", fontWeight: 600 }}>It does not:</p>
          <ul style={{ margin: "0 0 0 18px", padding: 0, listStyleType: "disc" }}>
            {SUPPORT_GRANT_DOES_NOT_PERMIT.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Card>
      </PageSection>

      <PageSection
        title="Support access requests and grants"
        action={
          <FilterBar>
            <FilterBar.Select
              label="Status"
              showLabel
              value={supportStatus}
              onChange={setSupportStatus}
              options={SUPPORT_STATUS_FILTERS.map((o) => ({
                value: o.value,
                label: o.label,
              }))}
            />
            <Button
              variant="secondary"
              size="sm"
              data-support-access-toggle-actors
              onClick={() => setShowAllActors((v) => !v)}
            >
              {showAllActors ? "Show only mine" : "Show all support staff"}
            </Button>
          </FilterBar>
        }
        >
        <p style={{ ...muted, marginTop: 0 }}>
          {showAllActors
            ? "Every request and grant on the platform. A grant discloses only to the staff member it names."
            : "Requests you sent and grants issued to you."}
        </p>
        {supportFailure ? (
          <Card
            variant="status"
            tone="risk"
            padding="compact"
            data-support-grants-failure={supportFailure.kind}
          >
            {supportFailure.message}
          </Card>
        ) : (
          <div data-support-grants-table>
            <DataTable<SupportGrant>
              ariaLabel="Support access requests and grants"
              columns={supportColumns}
              rows={supportGrants ?? []}
              getRowId={(g) => g.id}
              loading={!supportGrants}
              emptyState={
                <EmptyState variant="inline"
                  title="No support requests or grants"
                  purpose="Nothing matches this filter. Send a request below; it appears here as waiting until the customer answers."
                />
              }
              rowActions={(g) => {
                const status = g.effectiveStatus ?? (g.expired ? "EXPIRED" : g.status);
                if (status === "PENDING") {
                  return (
                    <Button
                      variant="secondary"
                      size="sm"
                      data-support-access-withdraw={g.id}
                      disabled={mutating}
                      onClick={() => void withdrawRequest(g)}
                    >
                      Withdraw
                    </Button>
                  );
                }
                if (status === "ACTIVE") {
                  return (
                    <Button
                      variant="destructive"
                      size="sm"
                      data-support-access-revoke={g.id}
                      disabled={mutating}
                      onClick={() => void revokeSupport(g)}
                    >
                      Revoke
                    </Button>
                  );
                }
                return <span style={muted}>—</span>;
              }}
            />
              {/* The count carries the server's own total for the same filter,
                  so a full page reads "Showing 50 of 137" rather than "50". */}
              <ResultCount
                shown={supportGrants?.length ?? 0}
                total={supportGrantsTotal ?? undefined}
                cap={supportGrantsLimit ?? undefined}
                noun="support request or grant"
                filtered={supportStatus !== SUPPORT_GRANTS_DEFAULT_STATUS}
                loading={supportGrants === null}
                data-testid="admin-support-grants-count"
              />
          </div>
        )}
      </PageSection>

      <PageSection
        title="Request support access"
        description="State the customer, the scope, the reason and the duration. The customer's owners and administrators approve or deny it in their own account."
      >
        <Card>
          <div style={{ display: "grid", gap: 12, maxWidth: 640 }}>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={muted}>Organization ID</span>
              <input
                className="app-input"
                value={mintOrgId}
                onChange={(e) => setMintOrgId(e.target.value)}
                placeholder="The customer organization this access is over"
                data-testid="mint-organization-id"
              />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={muted}>
                Workspace ID (optional: leave empty for every workspace of the
                customer)
              </span>
              <input
                className="app-input"
                value={requestWorkspaceId}
                onChange={(e) => setRequestWorkspaceId(e.target.value)}
                placeholder="Narrow the request to one workspace of that customer"
                data-testid="request-workspace-id"
              />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={muted}>
                Reason (shown to the customer, minimum 8 characters)
              </span>
              <input
                className="app-input"
                value={mintReason}
                onChange={(e) => setMintReason(e.target.value)}
                placeholder="Why this access is needed"
                data-testid="mint-reason"
              />
            </label>

            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
              <label style={{ display: "grid", gap: 4 }}>
                <span style={muted}>Duration once approved</span>
                <AppListbox
                  value={requestDurationMinutes}
                  options={SUPPORT_ACCESS_DURATION_OPTIONS.map((o) => ({
                    value: String(o.minutes),
                    label: o.label,
                  }))}
                  onChange={(next) => setRequestDurationMinutes(next)}
                  triggerProps={{ "data-testid": "request-duration" }}
                />
              </label>
              <Button
                size="sm"
                onClick={() => void requestSupportAccess()}
                disabled={requestBlockedReason !== null}
                title={requestBlockedReason ?? undefined}
                data-testid="support-access-send-request"
              >
                Send request to the customer
              </Button>
              {requestBlockedReason ? (
                <span className="app-field-help" style={{ alignSelf: "center" }}>
                  {requestBlockedReason}
                </span>
              ) : null}
            </div>
            <p style={{ ...muted, margin: 0 }}>
              The scope is the disclosure described above, over the customer or
              the one workspace you name. The approval is of exactly this
              request; to change the scope or the duration, withdraw it and send
              a new one.
            </p>

            <hr style={{ border: 0, borderTop: "1px solid var(--rule)", margin: "4px 0" }} />

            {/*
              OWN-2 / OA-13 — THE EMERGENCY START. Its own heading, its own
              reason, its own button. It uses the customer and reason above.
            */}
            <p style={{ margin: 0, fontWeight: 600 }} data-support-emergency-heading>
              Emergency start without customer approval
            </p>
            <p style={{ ...muted, margin: 0 }}>
              Only when no owner or administrator of the customer can be
              reached, for example during an outage on their side. It is
              recorded as an emergency start and never as an approval, on your
              trail and the customer&apos;s, with a notice to the customer&apos;s
              owners and administrators queued in the same step (you are told
              whether it was sent), and any of them can revoke it.
            </p>
            <ul style={{ ...muted, margin: 0, paddingLeft: 18 }} data-support-emergency-policy>
              {EMERGENCY_SUPPORT_POLICY.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={muted}>
                Why no customer approver could be reached (recorded and shown
                to the customer, minimum 8 characters)
              </span>
              <input
                className="app-input"
                value={mintApprovalException}
                onChange={(e) => setMintApprovalException(e.target.value)}
                placeholder="e.g. customer IdP outage, no administrator contactable"
                data-testid="mint-approval-exception"
              />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={muted}>
                Co-signature id (only during the 24 hours after the customer
                revoked support access or denied a request)
              </span>
              <input
                className="app-input"
                value={emergencyEscalationId}
                onChange={(e) => setEmergencyEscalationId(e.target.value)}
                placeholder="Leave empty unless a second administrator co-signed"
                data-testid="emergency-escalation-id"
              />
            </label>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
              <label style={{ display: "grid", gap: 4 }}>
                <span style={muted}>Emergency window</span>
                <AppListbox
                  value={emergencyDurationMinutes}
                  options={EMERGENCY_SUPPORT_DURATION_OPTIONS.map((o) => ({
                    value: String(o.minutes),
                    label: o.label,
                  }))}
                  onChange={(next) => setEmergencyDurationMinutes(next)}
                  triggerProps={{ "data-testid": "emergency-duration" }}
                />
              </label>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => void startEmergencySupportAccess()}
                disabled={emergencyStartBlockedReason !== null}
                title={emergencyStartBlockedReason ?? undefined}
                data-testid="support-access-emergency-start"
              >
                Start emergency support access
              </Button>
              {emergencyStartBlockedReason ? (
                <span className="app-field-help" style={{ alignSelf: "center" }}>
                  {emergencyStartBlockedReason}
                </span>
              ) : null}
            </div>

            <hr style={{ border: 0, borderTop: "1px solid var(--rule)", margin: "4px 0" }} />

            {/*
              W5 (PRA-C-02) — THE SECOND ADMINISTRATOR'S CO-SIGNATURE for an
              emergency start during the cool-down. For the other operator,
              never yourself; single use; valid 15 minutes.
            */}
            <p style={{ margin: 0, fontWeight: 600 }} data-support-cosign-heading>
              Co-sign another operator&apos;s emergency start
            </p>
            <p style={{ ...muted, margin: 0 }}>
              Needed only during the 24 hours after the customer revoked support
              access or denied a request. Your co-signature lets the operator you
              name start one read-only emergency grant over this customer within
              15 minutes. The caps and the daily limit still apply.
            </p>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={muted}>Customer organization ID</span>
              <input
                className="app-input"
                value={cosignOrgId}
                onChange={(e) => setCosignOrgId(e.target.value)}
                data-testid="cosign-organization-id"
              />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={muted}>Operator user ID (the colleague who will start it)</span>
              <input
                className="app-input"
                value={cosignOperatorId}
                onChange={(e) => setCosignOperatorId(e.target.value)}
                data-testid="cosign-operator-id"
              />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={muted}>Escalation reason (recorded, minimum 20 characters)</span>
              <input
                className="app-input"
                value={cosignReason}
                onChange={(e) => setCosignReason(e.target.value)}
                placeholder="Why access cannot wait for the customer"
                data-testid="cosign-reason"
              />
            </label>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => void cosignEmergencyStart()}
                disabled={cosignBlockedReason !== null}
                title={cosignBlockedReason ?? undefined}
                data-testid="support-access-cosign"
              >
                Co-sign emergency start
              </Button>
              {cosignBlockedReason ? (
                <span className="app-field-help" style={{ alignSelf: "center" }}>
                  {cosignBlockedReason}
                </span>
              ) : null}
            </div>

            <hr style={{ border: 0, borderTop: "1px solid var(--rule)", margin: "4px 0" }} />

            <p style={{ ...muted, margin: 0 }}>
              Break-glass is a different capability, for an incident in which
              the ordinary permission model cannot be used. It grants a
              pre-agreed emergency identity, not you, and it is not support
              access.
            </p>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={muted}>Emergency user ID</span>
              <input
                className="app-input"
                value={emergencyUserId}
                onChange={(e) => setEmergencyUserId(e.target.value)}
                placeholder="The identity that will hold emergency access"
                data-testid="break-glass-user-id"
              />
            </label>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
              <label style={{ display: "grid", gap: 4 }}>
                <span style={muted}>Emergency role</span>
                <AppListbox
                  value={emergencyRole}
                  options={[
                    { value: "EMERGENCY_READ_ONLY", label: "Emergency read only" },
                    { value: "EMERGENCY_OPERATOR", label: "Emergency operator" },
                  ]}
                  onChange={(next) => setEmergencyRole(next)}
                  triggerProps={{ "data-testid": "break-glass-role" }}
                />
              </label>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => void activateBreakGlass()}
                disabled={
                  mutating ||
                  !mintOrgId.trim() ||
                  !emergencyUserId.trim() ||
                  mintReason.trim().length < 8
                }
                title={breakGlassBlockedReason ?? undefined}
              >
                Activate break-glass
              </Button>
              {breakGlassBlockedReason ? (
                <span className="app-field-help" style={{ alignSelf: "center" }}>
                  {breakGlassBlockedReason}
                </span>
              ) : null}
            </div>
          </div>
        </Card>
      </PageSection>

      <PageSection
        title="Break-glass emergency grants"
        action={
          <FilterBar>
            <FilterBar.Select
              label="Status"
              showLabel
              value={emergencyStatus}
              onChange={setEmergencyStatus}
              options={STATUS_FILTERS.map((o) => ({
                value: o.value,
                label: o.label,
              }))}
            />
          </FilterBar>
        }
        >
        <p style={{ ...muted, marginTop: 0 }}>
          Emergency access grants across the platform. Activation is above and
          requires a recorded strong-auth proof; this console also shows the
          lifecycle and cuts access.
        </p>
        {emergencyFailure ? (
          <Card
            variant="status"
            tone="risk"
            padding="compact"
            data-break-glass-failure={emergencyFailure.kind}
          >
            {emergencyFailure.message}
          </Card>
        ) : (
          <div data-break-glass-table>
            <DataTable<EmergencyGrant>
              ariaLabel="Break-glass emergency grants"
              columns={emergencyColumns}
              rows={emergencyGrants ?? []}
              getRowId={(g) => g.id}
              loading={!emergencyGrants}
              emptyState={
                <EmptyState variant="inline"
                  title="No emergency grants"
                  purpose="No break-glass grant matches this filter. That is the expected steady state."
                />
              }
              rowActions={(g) =>
                g.status === "ACTIVE" && !g.expired ? (
                  <Button
                    variant="destructive"
                    size="sm"
                    data-break-glass-revoke={g.id}
                    disabled={mutating}
                    onClick={() => void revokeEmergency(g)}
                  >
                    Revoke
                  </Button>
                ) : (
                  <span style={muted}>—</span>
                )
              }
            />
          </div>
        )}
      </PageSection>

      <StepUpModal control={stepUp} />
    </PageShell>
  );
}

/** A cancelled challenge is a decision, not a failure. */
function isStepUpCancel(err: unknown): boolean {
  return (err as { code?: string })?.code === "STEP_UP_CANCEL";
}

const muted: React.CSSProperties = { fontSize: 12, color: "var(--ink-muted)" };
