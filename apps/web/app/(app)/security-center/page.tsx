"use client";
import { useAssuranceCopy as useExpansionCopy } from "../../../lib/assurance-copy/use-assurance-copy";

/**
 * Phase 19 — Security Center.
 *
 * Workspace-internal operator console for:
 *   - MFA policy (read + change)
 *   - the current operator's risk snapshot
 *   - trusted devices (list + revoke)
 *   - recent session revocations
 *
 * Wording: operational only. We say "step-up required", "session
 * restricted", "device revoked". We never say "certified", "fraud
 * proof", or "impossible to bypass".
 */

import { identifierLabel } from "@proovra/shared";
import { toSafeUserError } from "../../../lib/feedback/toSafeUserError";
import { useEffect, useState } from "react";
import Link from "next/link";

import { apiFetch } from "../../../lib/api";
import { formatUserDate, formatUtcAuditDateTime } from "../../../lib/date";
import { useTeamId } from "../../../lib/platform-context";
import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
import { useConfirmAction } from "../../../components/ui/ConfirmActionModal";
import {
  StepUpModal,
  isStepUpCancelled,
  useStepUpAction,
} from "../../../components/identity-security/StepUpModal";
import { PageShell, PageHeader, PageSection } from "../../../components/ui/PageShell";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import {
  DataTable,
  type DataTableColumn,
} from "../../../components/ui/DataTable";
import { EmptyState } from "../../../components/ui/EmptyState";
import { StatusBadge } from "../../../components/ui/StatusBadge";
import { sessionRevocationScopeLabel } from "../../../lib/labels/identityOrgLabels";
import {
  readTelemetryScope,
  telemetryOffersRevoke,
  trustedDeviceOffersRemoveTrust,
  type TelemetryScope,
} from "../../../lib/identity/telemetry-scope";
// Phase IA-collapse — `PersonalSecuritySections` (password, my sessions,
// security events) moved to the new Account Security home at
// `/settings/security` (route id `account.security`). This page is now
// the workspace operator-facing Identity & Security console — MFA
// policy, trusted devices, session revocations, MFA recovery
// approvals. The component file remains in place because the new
// Account Security page imports it from here.
import {
  AccessAnomaliesCard,
  OrgHealthSnapshotCard,
} from "../../../components/hidden-feature-panels/HiddenFeaturePanels";
// PHASE 13 — capture-trust device registry (revoke) + the CREATE leg of
// lost-factor MFA recovery. Both routes were registered with no product
// surface at all; see the component headers for the exact contracts.
import { CaptureDevicesSection } from "./components/CaptureDevicesSection";
import { MfaRecoveryRequestPanel } from "../../../components/mfa-recovery/MfaRecoveryRequestPanel";

type MfaPolicyLevel =
  | "OFF"
  | "ADMINS_ONLY"
  | "REVIEWERS_AND_ABOVE"
  | "ALL_MEMBERS"
  | "HIGH_RISK_ONLY";

type Policy = {
  teamId: string;
  level: MfaPolicyLevel;
  stepUpTtlSeconds: number;
  trustedDeviceTtlDays: number;
  mfaRequiredFlag: boolean;
  ssoReadyFlag: boolean;
  scimReadyFlag: boolean;
};

type CurrentUserRequirement = {
  required: boolean;
  reason: "off" | "role_in_policy" | "risk_high" | "action_force" | "fail_closed";
  policyLevel: MfaPolicyLevel;
};

type TrustedDevice = {
  id: string;
  userId: string;
  uaPreview: string | null;
  ipPreview: string | null;
  status: "ACTIVE" | "REVOKED";
  trustedUntilUtc: string;
  firstSeenAtUtc: string;
  lastSeenAtUtc: string;
  revokedAtUtc: string | null;
};

type RevokedSession = {
  id: string;
  userId: string;
  scope: "SINGLE_SESSION" | "ALL_FOR_USER";
  reason: string;
  revokedAtUtc: string;
  revokedByUserId: string | null;
};

type RiskSnapshot = {
  level: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  score: number;
  signalCount: number;
};

// Phase 38.10 — wrap in canonical PageRouteGate.
export default function SecurityCenterPage() {
  return (
    <PageRouteGate routeId="workspace.security_center">
      <SecurityCenterPageInner />
    </PageRouteGate>
  );
}

function SecurityCenterPageInner() {
  const expansionCopy = useExpansionCopy();
  const teamId = useTeamId();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [requirement, setRequirement] = useState<CurrentUserRequirement | null>(
    null,
  );
  const [devices, setDevices] = useState<TrustedDevice[] | null>(null);
  const [revocations, setRevocations] = useState<RevokedSession[] | null>(null);
  // B1-F-003 — a read-only role gets only its own rows (`scope: "self"`) and
  // is never offered the administrator's Revoke buttons.
  const [devicesScope, setDevicesScope] = useState<TelemetryScope>("legacy");
  const [revocationsScope, setRevocationsScope] = useState<TelemetryScope>("legacy");
  const [myRisk, setMyRisk] = useState<RiskSnapshot | null>(null);
  // R8.1.3 — per-user MFA enrollment status. Sourced from the
  // canonical orchestrator's read-only `/v1/identity/mfa/factors`.
  const [myMfa, setMyMfa] = useState<{
    hasMfa: boolean;
    activeFactors: number;
    recoveryCodesRemaining: number;
  } | null>(null);
  // R8.1.4 — admin view of pending lost-factor recovery requests
  // for the active team. Empty list when there are none OR when the
  // operator isn't an admin of the team (the API returns 403).
  const [pendingRecoveryRequests, setPendingRecoveryRequests] = useState<
    ReadonlyArray<{
      id: string;
      userId: string;
      reason: string;
      requiredApprovals: number;
      approvalCount: number;
      expiresAt: string;
      createdAt: string;
    }>
  >([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { confirm, askReason } = useConfirmAction();
  const stepUp = useStepUpAction({ teamId });

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    const qs = `?teamId=${encodeURIComponent(teamId)}`;
    Promise.all([
      apiFetch(`/v1/identity-security/mfa-policy${qs}`, { method: "GET" }),
      apiFetch(`/v1/identity-security/devices${qs}`, { method: "GET" }).catch(
        () => ({ devices: [] }),
      ),
      apiFetch(`/v1/identity-security/sessions${qs}`, { method: "GET" }).catch(
        () => ({ revoked: [] }),
      ),
      apiFetch(`/v1/identity-security/risk/me${qs}`, { method: "GET" }).catch(
        () => null,
      ),
      // R8.1.3 — current operator's MFA enrollment snapshot.
      apiFetch(`/v1/identity/mfa/factors`, { method: "GET" }).catch(
        () => null,
      ),
      // R8.1.4 — admin queue of lost-factor recovery requests for
      // the active team. The endpoint enforces OWNER/ADMIN scope
      // and returns 403 for non-admins; we treat 403 as "empty list".
      apiFetch(
        `/v1/identity/mfa-admin/recovery-requests/${encodeURIComponent(
          teamId,
        )}`,
        { method: "GET" },
      ).catch(() => ({ requests: [] })),
    ])
      .then(
        ([p, d, s, r, mfa, rec]: [
          { policy: Policy; currentUserRequirement: CurrentUserRequirement },
          { devices: TrustedDevice[]; scope?: unknown },
          { revoked: RevokedSession[]; scope?: unknown },
          RiskSnapshot | null,
          {
            hasMfa: boolean;
            factors: ReadonlyArray<{ status: string }>;
            recoveryCodesRemaining: number;
          } | null,
          {
            requests?: ReadonlyArray<{
              id: string;
              userId: string;
              reason: string;
              requiredApprovals: number;
              approvalCount: number;
              expiresAt: string;
              createdAt: string;
            }>;
          },
        ]) => {
          if (cancelled) return;
          setPolicy(p.policy);
          setRequirement(p.currentUserRequirement);
          setDevices(d.devices ?? []);
          setDevicesScope(readTelemetryScope(d));
          setRevocations(s.revoked ?? []);
          setRevocationsScope(readTelemetryScope(s));
          setMyRisk(r);
          if (mfa) {
            setMyMfa({
              hasMfa: mfa.hasMfa,
              activeFactors: mfa.factors.filter((f) => f.status === "ACTIVE")
                .length,
              recoveryCodesRemaining: mfa.recoveryCodesRemaining,
            });
          } else {
            setMyMfa(null);
          }
          setPendingRecoveryRequests(rec.requests ?? []);
          setError(null);
        },
      )
      .catch((err: { message?: string }) => {
        if (cancelled) return;
        setError(toSafeUserError(err, { message: "Could not load security data." }).message);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId]);

  async function revokeDevice(deviceId: string) {
    if (!teamId) return;
    const reason = await askReason({
      title: expansionCopy.text("Revoke this device?"),
      description: expansionCopy.text("The reason is internal only."),
      reasonLabel: expansionCopy.text("Reason for revoking"),
      confirmLabel: expansionCopy.text("Revoke device"),
      tone: "danger",
      testId: "security-center-device-revoke",
    });
    if (!reason) return;
    setBusy(true);
    try {
      // Closure 2 ("sem" item 3) — another member's device needs the
      // operator's step-up (401 STEP_UP_REQUIRED, answered by the modal);
      // one's own device is removed without one.
      await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch(`/v1/identity-security/devices/${deviceId}/revoke`, {
          method: "POST",
          headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({ teamId, reason }),
        }),
      );
      const fresh: { devices: TrustedDevice[]; scope?: unknown } = await apiFetch(
        `/v1/identity-security/devices?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      );
      setDevices(fresh.devices ?? []);
      setDevicesScope(readTelemetryScope(fresh));
    } catch (err) {
      if (((err as { code?: string }).code ?? "").toUpperCase() === "STEP_UP_CANCEL") return;
      alert(toSafeUserError(err, { message: "Revoke failed." }).message);
    } finally {
      setBusy(false);
    }
  }

  async function revokeAllForUser(userId: string) {
    if (!teamId) return;
    const ok = await confirm({
      title: expansionCopy.text("Revoke ALL active sessions for this user?"),
      description:
        expansionCopy.text("The user will be signed out from every device. They can sign back in if their account is otherwise active."),
      confirmLabel: expansionCopy.text("Revoke all sessions"),
      tone: "danger",
      testId: "security-center-revoke-all-for-user",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch("/v1/identity-security/sessions/revoke-all", {
          method: "POST",
          headers: { "content-type": "application/json", ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({ teamId, userId, reason: "OPERATOR_REVOKED" }),
        }),
      );
      const fresh: { revoked: RevokedSession[]; scope?: unknown } = await apiFetch(
        `/v1/identity-security/sessions?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      );
      setRevocations(fresh.revoked ?? []);
      setRevocationsScope(readTelemetryScope(fresh));
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      alert(toSafeUserError(err, { message: "Revoke-all failed." }).message);
    } finally {
      setBusy(false);
    }
  }

  const deviceColumns: DataTableColumn<TrustedDevice>[] = [
    {
      key: "device",
      header: expansionCopy.text("Device"),
      render: (d) => (
        <div>
          <div style={{ fontWeight: 600 }}>
            {expansionCopy.text(d.uaPreview ?? "Unknown device")}{expansionCopy.text(" ")}
            <span style={chipStyle}>{expansionCopy.text(d.userId.slice(0, 8))}{expansionCopy.text("…")}</span>
          </div>
          <div style={mutedStyle}>{expansionCopy.text("ip ")}{expansionCopy.text(d.ipPreview ?? "—")}{expansionCopy.text(" · last seen")}{expansionCopy.text(" ")}
            {expansionCopy.text(formatUtcAuditDateTime(d.lastSeenAtUtc))}{expansionCopy.text(" · trusted until")}{expansionCopy.text(" ")}
            {expansionCopy.text(formatUserDate(d.trustedUntilUtc))}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      header: expansionCopy.text("Status"),
      nowrap: true,
      render: (d) => <StatusBadge status={d.status} />,
    },
  ];

  const revocationColumns: DataTableColumn<RevokedSession>[] = [
    {
      key: "user",
      header: expansionCopy.text("User"),
      render: (r) => (
        <div>
          <div style={{ fontWeight: 600 }}>
            {expansionCopy.text(r.userId.slice(0, 8))}{expansionCopy.text("…")}{expansionCopy.text(" ")}
            <span style={chipStyle}>{expansionCopy.text(sessionRevocationScopeLabel(r.scope))}</span>
          </div>
          <div style={mutedStyle}>{expansionCopy.text("reason ")}{r.reason}{expansionCopy.text(" · at ")}{expansionCopy.text(formatUtcAuditDateTime(r.revokedAtUtc))}
          </div>
        </div>
      ),
    },
  ];

  return (
    <PageShell
      header={
        expansionCopy.text(<PageHeader
          eyebrow={expansionCopy.text("Security Center")}
          title={expansionCopy.text("Identity & Security")}
          subtitle={
            <>{expansionCopy.text("Workspace identity operations: MFA policy, trusted devices, session revocations, MFA recovery approvals, and the current operator's risk snapshot. State is read in real time and never cached client-side beyond the page lifecycle. For personal account controls (password, your sessions, security events), open")}{expansionCopy.text(" ")}
              <Link href="/settings#security" style={linkStyle}>{expansionCopy.text("Account security")}</Link>{expansionCopy.text(".")}</>
          }
        />)
      }
    >
      {expansionCopy.text(error ? (
        <Card variant="status" tone="risk">
          {expansionCopy.text(error)}
        </Card>
      ) : null)}

      {/* Phase IA-collapse — `PersonalSecuritySections` (password,
          sessions, security events) moved to `/settings/security`
          (route id `account.security`). This console is now purely
          workspace operator-facing. */}

      {!teamId ? (
        <EmptyState
          framed
          title={expansionCopy.text("Switch to a workspace to use security center")}
          purpose="Identity and security operations are scoped to a workspace. Open a workspace you administer to manage MFA policy, trusted devices, and session revocations."
        />
      ) : (
        <>
          {/* Phase Final-Hidden-Feature-Surfacing — AccessAnomaly card.
              Workspace anomaly detector output (OPEN + ACKNOWLEDGED)
              read from the canonical service via the thin
              `/v1/security-center/access-anomalies` route. */}
          <AccessAnomaliesCard teamId={teamId} />

          {/* Phase Final-Hidden-Feature-Surfacing — workspace health
              snapshot. Reads the latest OrganizationalHealthSnapshot
              row via the new `/v1/dashboard/org-health` route. */}
          <OrgHealthSnapshotCard teamId={teamId} />

          {/*
            WCC-NEW-011 — ONE MFA POLICY EDITOR. This section used to change the
            level through PUT /v1/identity-security/mfa-policy: no Enterprise
            entitlement check, no version predicate, no fail-mode control —
            while Workspace security carried the versioned, entitled editor for
            the same policy. It now states the current policy and hands off to
            that one editor.
          */}
          <PageSection title={expansionCopy.text("MFA policy")}>
            <Card variant="admin">
              {expansionCopy.text(policy ? (
                <>
                  <p style={{ ...mutedStyle, marginTop: 0 }}>{expansionCopy.text("Current level: ")}<strong>{expansionCopy.text(identifierLabel(policy.level))}</strong>{expansionCopy.text(" · step-up TTL")}{expansionCopy.text(" ")}
                    {policy.stepUpTtlSeconds}{expansionCopy.text("s · trusted-device TTL")}{expansionCopy.text(" ")}
                    {policy.trustedDeviceTtlDays}{expansionCopy.text("d")}</p>
                  <a
                    href="/security-center/posture#mfa-policy"
                    className="app-secondary-action"
                    data-security-center-mfa-policy-link
                  >{expansionCopy.text("Manage MFA policy")}</a>
                  {expansionCopy.text(requirement?.required ? (
                    <p style={warnBoxStyle}>{expansionCopy.text("Step-up verification is currently required for your role (")}{requirement.reason}{expansionCopy.text(").")}</p>
                  ) : null)}
                </>
              ) : (
                <p style={{ ...mutedStyle, margin: 0 }}>{expansionCopy.text("Loading…")}</p>
              ))}
            </Card>
          </PageSection>

          {/* R8.1.3 — operator's own MFA enrollment snapshot. Surfaces
              policy-vs-enrollment delta so an admin who turned on
              REQUIRED_FOR_ALL can see whether THEIR own account is
              actually compliant. */}
          <PageSection title={expansionCopy.text("Your MFA enrollment")}>
            <Card
              variant={
                myMfa && !myMfa.hasMfa && policy && policy.level !== "OFF"
                  ? "status"
                  : "summary"
              }
              tone="pending"
              data-cc-mfa-enrollment-card
            >
              {expansionCopy.text(myMfa ? (
                <>
                  <p style={{ ...mutedStyle, marginTop: 0 }}>{expansionCopy.text("Active factors: ")}<strong>{myMfa.activeFactors}</strong>{expansionCopy.text(" · recovery codes remaining:")}{expansionCopy.text(" ")}
                    <strong>{myMfa.recoveryCodesRemaining}</strong>
                  </p>
                  {expansionCopy.text(!myMfa.hasMfa && policy && policy.level !== "OFF" ? (
                    <p style={warnBoxStyle} data-cc-mfa-enrollment-warning>{expansionCopy.text("This workspace requires MFA but you have no enrolled factor. Enroll an authenticator to keep access to sensitive operations.")}</p>
                  ) : null)}
                  {expansionCopy.text(!myMfa.hasMfa ? (
                    <p style={{ ...mutedStyle, marginBottom: 0 }}>{expansionCopy.text("Enroll an authenticator under")}{expansionCopy.text(" ")}
                      <Link
                        href="/settings#security"
                        style={{ color: "inherit", textDecoration: "underline" }}
                      >{expansionCopy.text("Settings → Security")}</Link>{expansionCopy.text(" ")}{expansionCopy.text("to satisfy organization policy.")}</p>
                  ) : null)}
                </>
              ) : (
                <p style={{ ...mutedStyle, margin: 0 }}>{expansionCopy.text("Loading…")}</p>
              ))}
              {/* PHASE 13 — the CREATE leg of lost-factor recovery. The
                  verify + admin approve/reject legs were already wired;
                  nothing in the product could file the request they act
                  on. POSTs /v1/identity/mfa-admin/recovery-requests. */}
              <MfaRecoveryRequestPanel teamId={teamId} />
            </Card>
          </PageSection>

          {/* R8.1.4 — admin queue of pending lost-factor recovery
              requests for the active team. The API returns 403 for
              non-admins; the empty-list render path covers both the
              "no requests pending" AND the "not an admin" cases. */}
          {pendingRecoveryRequests.length > 0 ? (
            <PageSection title={expansionCopy.text("Pending MFA recovery requests")}>
              <Card variant="status" tone="pending" data-cc-mfa-recovery-admin-card>
                <p style={{ ...mutedStyle, marginTop: 0 }}>{expansionCopy.text("Members who have requested a lost-factor reset. Each approval revokes the user's current MFA factors and forces them to re-enroll on next login — it does NOT grant a session.")}</p>
                <ul style={listStyle}>
                  {expansionCopy.text(pendingRecoveryRequests.map((rq) => (
                    <li
                      key={rq.id}
                      style={rowStyle}
                      data-cc-mfa-recovery-request-row
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600 }}>{expansionCopy.text("User")}{expansionCopy.text(" ")}
                          <span style={chipStyle}>{expansionCopy.text(rq.userId.slice(0, 8))}{expansionCopy.text("…")}</span>
                        </div>
                        <div style={mutedStyle}>{rq.reason}</div>
                        <div style={mutedStyle}>{expansionCopy.text("approvals ")}{rq.approvalCount}{expansionCopy.text("/")}{rq.requiredApprovals}{expansionCopy.text(" · expires ")}{expansionCopy.text(formatUtcAuditDateTime(rq.expiresAt))}
                        </div>
                      </div>
                    </li>
                  )))}
                </ul>
                <p style={mutedStyle}>{expansionCopy.text("Approve, reject, or audit each request from the dedicated admin console.")}</p>
                <Link href="/security-center/mfa-recovery" data-cc-link="mfa-recovery-console">
                  <Button variant="primary" size="sm">{expansionCopy.text("Open MFA recovery console →")}</Button>
                </Link>
              </Card>
            </PageSection>
          ) : null}

          <PageSection title={expansionCopy.text("My session risk")}>
            <Card
              variant="status"
              tone={
                myRisk
                  ? myRisk.level === "LOW"
                    ? "verified"
                    : myRisk.level === "MEDIUM"
                      ? "pending"
                      : "risk"
                  : "neutral"
              }
            >
              {expansionCopy.text(myRisk ? (
                <div style={summaryRowStyle}>
                  <Stat label={expansionCopy.text("Level")} value={myRisk.level} />
                  <Stat label={expansionCopy.text("Score")} value={String(myRisk.score)} />
                  <Stat label={expansionCopy.text("Signals")} value={String(myRisk.signalCount)} />
                </div>
              ) : (
                <p style={{ ...mutedStyle, marginTop: 0 }}>{expansionCopy.text("Loading…")}</p>
              ))}
              <p style={{ ...mutedStyle, marginBottom: 0 }}>{expansionCopy.text("Detailed signal kinds are visible to operators with access review permission only.")}</p>
            </Card>
          </PageSection>

          <PageSection
            title={expansionCopy.text(devicesScope === "self" ? "Your trusted devices" : "Trusted devices")}
          >
            {expansionCopy.text(devicesScope === "self" ? (
              <p style={{ ...mutedStyle, marginTop: 0 }} data-cc-devices-self-note>{expansionCopy.text("These are your own trusted devices. You can revoke any of them. Workspace owners and admins manage every member's devices.")}</p>
            ) : null)}
            <DataTable<TrustedDevice>
              ariaLabel={expansionCopy.text(devicesScope === "self" ? "Your trusted devices" : "Trusted devices")}
              columns={deviceColumns}
              rows={devices ?? []}
              getRowId={(d) => d.id}
              loading={devices === null}
              rowActions={(d) =>
                d.status === "ACTIVE" && trustedDeviceOffersRemoveTrust(devicesScope) ? (
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={busy}
                    onClick={() => void revokeDevice(d.id)}
                  >{expansionCopy.text("Revoke")}</Button>
                ) : null
              }
              emptyState={
                <EmptyState
                  compact
                  title={expansionCopy.text("No trusted devices recorded")}
                  purpose="Browsers recorded as recognised appear here. Recording or revoking a browser does not change when a second factor is asked for."
                />
              }
            />
          </PageSection>

          {/* PHASE 13 — the CAPTURE trust registry. Distinct from the
              step-up "Trusted devices" table above: these rows are the
              signing devices behind at-source capture, addressed by
              /v1/capture/devices and revoked by
              POST /v1/capture/devices/:id/revoke. */}
          <CaptureDevicesSection teamId={teamId} />

          <PageSection
            title={
              expansionCopy.text(revocationsScope === "self"
                ? "Your recent session revocations"
                : "Recent session revocations")
            }
          >
            <DataTable<RevokedSession>
              ariaLabel={
                expansionCopy.text(revocationsScope === "self"
                  ? "Your recent session revocations"
                  : "Recent session revocations")
              }
              columns={revocationColumns}
              rows={revocations ?? []}
              getRowId={(r) => r.id}
              loading={revocations === null}
              rowActions={
                telemetryOffersRevoke(revocationsScope)
                  ? (r) => (
                      <Button
                        variant="destructive"
                        size="sm"
                        disabled={busy}
                        onClick={() => void revokeAllForUser(r.userId)}
                      >{expansionCopy.text("Revoke all for user")}</Button>
                    )
                  : undefined
              }
              emptyState={
                <EmptyState
                  compact
                  title={expansionCopy.text("No revocations recorded")}
                  purpose="Operator-initiated session revocations for this workspace are logged here."
                />
              }
            />
          </PageSection>
        </>
      )}
      <StepUpModal control={stepUp} />
    </PageShell>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-assurance-ui={expansionCopy.locale === "de" ? "de" : undefined} style={statStyle}>
      <div style={{ fontSize: 20, fontWeight: 700, color: "#0f172a" }}>
        {value}
      </div>
      <div style={mutedStyle}>{expansionCopy.text(label)}</div>
    </div>
  );
}

const mutedStyle: React.CSSProperties = { fontSize: 13, color: "#64748b" };
// Phase IA-collapse — inline link to Account security home.
const linkStyle: React.CSSProperties = {
  color: "#0f172a",
  textDecoration: "underline",
  fontWeight: 600,
};
const summaryRowStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
  gap: 12,
  marginBottom: 12,
};
const statStyle: React.CSSProperties = {
  padding: 10,
  background: "#f8fafc",
  border: "1px solid #e2e8f0",
  borderRadius: 8,
};
const listStyle: React.CSSProperties = {
  listStyle: "none",
  padding: 0,
  margin: 0,
};
const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  padding: "10px 8px",
  borderBottom: "1px solid #e2e8f0",
};
const chipStyle: React.CSSProperties = {
  padding: "2px 6px",
  fontSize: 10,
  fontWeight: 600,
  borderRadius: 999,
  background: "#eff6ff",
  color: "#1e40af",
  border: "1px solid #93c5fd",
  marginLeft: 6,
};
const warnBoxStyle: React.CSSProperties = {
  marginTop: 8,
  padding: 12,
  background: "#fffbeb",
  color: "#92400e",
  border: "1px solid #fcd34d",
  borderRadius: 8,
  fontSize: 13,
};
