"use client";
import { filterOptionLabel } from "../../../../lib/filter-option-copy";
import {useCollaborationCopy as useExpansionCopy} from "../../../../lib/collaboration-copy/use-collaboration-copy";
import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";

/**
 * Phase A.1B — Organization detail (operational console).
 *
 * Sectioned layout — every section is wired to a real audited
 * endpoint:
 *
 *   1. Header   → GET  /v1/orgs/:id                (read)
 *   2. Overview → derived counts (members, workspaces, pending invites,
 *                 owners, last audit)
 *   3. Settings → PATCH /v1/orgs/:id               (admin+)
 *   4. Members  → GET  /v1/orgs/:id/members        (member+)
 *                 PATCH /v1/orgs/:id/members/:mid  (admin+)
 *                 DELETE /v1/orgs/:id/members/:mid (admin+)
 *   5. Invites  → GET  /v1/orgs/:id/invites        (admin+)
 *                 POST /v1/orgs/:id/invites        (admin+)
 *                 POST /v1/orgs/:id/invites/:iid/resend
 *                 DELETE /v1/orgs/:id/invites/:iid
 *   6. Workspaces → GET /v1/orgs/:id/workspaces    (member+)
 *                 POST /v1/orgs/:id/workspaces/:teamId/suspend (admin+)
 *                 POST /v1/orgs/:id/workspaces/:teamId/resume  (admin+)
 *   7. Audit    → GET  /v1/orgs/:id/audit-events?cursor=&take=&type=
 *                 (auditor+)
 *
 * Operational rules:
 *
 *   - All CTAs are wired to real audited endpoints. Lifecycle actions
 *     (leave — lifecycle Phase 1; transfer ownership + organization
 *     closure — lifecycle Phase 6) are fully self-service: leave in the
 *     header for non-owners, transfer/closure in the owner-only
 *     lifecycle section below.
 *   - Billing visibility is honest: Phase 2.7X has not unified org-
 *     level billing yet — per-workspace billing remains the source of
 *     truth. We deep-link to /teams (Workspace administration) and
 *     /billing rather than render a fake plan/seats card.
 *   - Governance visibility surfaces what the canonical endpoints
 *     ALREADY own (member role distribution, pending invite count,
 *     last audit event). No invented signals.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";

import { apiFetch } from "../../../../lib/api";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import { usePlatformContext } from "../../../../lib/platform-context";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { OrgWorkspaceLifecycleControls } from "../../../../components/organizations/OrgWorkspaceLifecycleControls";
import { OrgOwnershipOffer } from "./_components/OrgOwnershipOffer";
import { OrgDataExportPanel } from "./_components/OrgDataExportPanel";
import { OrgPayerPanel } from "./_components/OrgPayerPanel";
import {
  formatUserDate,
  formatUserTime,
  formatUtcAuditDateTime,
} from "../../../../lib/date";
import { PageShell, PageHeader } from "../../../../components/ui/PageShell";
import { Card } from "../../../../components/ui/Card";
import { Button } from "../../../../components/ui/Button";
import { Badge, type BadgeTone } from "../../../../components/ui/Badge";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { identifierLabel } from "@proovra/shared";
import {
  planLabel,
  workspaceBillingStatusLabel,
} from "../../../../lib/labels/identityOrgLabels";
import {
  StepUpVerify,
  extractStepUp,
  type StepUpMethods,
  type StepUpProof,
} from "../../security-center/components/PersonalSecuritySections";

// ---------------------------------------------------------------------------
// Types — mirror Phase 2.7X Stage 3/4/5 wire shapes.
// ---------------------------------------------------------------------------

type OrgRole =
  | "ORG_OWNER"
  | "ORG_ADMIN"
  | "ORG_SECURITY_ADMIN"
  | "ORG_BILLING_ADMIN"
  | "ORG_AUDITOR"
  | "ORG_MEMBER";

const ROLE_RANK: Record<OrgRole, number> = {
  ORG_OWNER: 5,
  ORG_ADMIN: 4,
  ORG_SECURITY_ADMIN: 3,
  ORG_BILLING_ADMIN: 3,
  ORG_AUDITOR: 2,
  ORG_MEMBER: 1,
};

const ROLE_LABELS: Record<OrgRole, string> = {
  ORG_OWNER: "Owner",
  ORG_ADMIN: "Admin",
  ORG_SECURITY_ADMIN: "Security admin",
  ORG_BILLING_ADMIN: "Billing admin",
  ORG_AUDITOR: "Auditor",
  ORG_MEMBER: "Member",
};

const ALL_ROLES: OrgRole[] = [
  "ORG_OWNER",
  "ORG_ADMIN",
  "ORG_SECURITY_ADMIN",
  "ORG_BILLING_ADMIN",
  "ORG_AUDITOR",
  "ORG_MEMBER",
];

type OrgResponse = {
  organizationId: string;
  name: string;
  legalName: string | null;
  legalEmail: string | null;
  // Phase A.1B Wave 2 — full metadata round-trip on the GET so the
  // Settings panel can prefill every field the PATCH accepts.
  address: string | null;
  timezone: string | null;
  logoUrl: string | null;
  status: "ACTIVE" | "SUSPENDED" | "ARCHIVED";
  billingOwnerUserId: string | null;
  verificationState: string | null;
  verifiedAtUtc: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * PV-OD-003 — SYSTEM is the organization the platform provisioned for a
   * workspace (every personal workspace has one); CUSTOMER is a customer
   * organization. Only a customer organization is offered the Enterprise
   * organization-admin console.
   */
  organizationKind?: "SYSTEM" | "CUSTOMER";
  callerRole: OrgRole;
  summary: {
    memberCount: number;
    workspaceCount: number;
    pendingInviteCount: number;
  };
};

type MembersResponse = {
  organizationId: string;
  /** Whole-organization counts; the member list is one page (CAP-10). */
  summary: { totalMembers: number; byRole?: Partial<Record<OrgRole, number>> };
  members: Array<{
    membershipId: string;
    userId: string;
    email: string | null;
    displayName: string | null;
    role: OrgRole;
    memberSince: string;
  }>;
};

type WorkspaceBilling = {
  plan: string;
  status: string;
  includedSeats: number;
  overSeatLimit: boolean;
  billingOwnerUserId: string | null;
};

type WorkspacesResponse = {
  organizationId: string;
  summary: { totalWorkspaces: number };
  // Phase A.1B Wave 2 — billing visibility flag. true when caller is
  // ORG_OWNER / ORG_ADMIN / ORG_BILLING_ADMIN; false otherwise.
  callerCanSeeBilling: boolean;
  workspaces: Array<{
    workspaceId: string;
    name: string;
    isPersonal: boolean;
    createdAt: string;
    // Optional — present only when callerCanSeeBilling = true.
    billing?: WorkspaceBilling;
  }>;
};

type AuditResponse = {
  organizationId: string;
  summary: {
    totalEvents: number;
    nextCursor?: string | null;
    appliedTake?: number;
    appliedEventTypeFilter?: string[] | null;
  };
  events: Array<{
    id: string;
    actorUserId: string | null;
    actorEmail: string | null;
    actorDisplayName: string | null;
    eventType: string;
    targetType: string;
    targetId: string | null;
    metadata: unknown;
    createdAt: string;
  }>;
};

type PendingInvitesResponse = {
  organizationId: string;
  summary: { totalPending: number };
  invites: Array<{
    inviteId: string;
    email: string;
    role: OrgRole;
    invitedByUserId: string;
    expiresAt: string;
    lastResentAt: string | null;
    resendCount: number;
    createdAt: string;
  }>;
};

type Loadable<T> =
  | { kind: "loading" }
  | { kind: "ready"; data: T }
  | { kind: "error"; message: string; status: number };

// ---------------------------------------------------------------------------
// Page entry.
// ---------------------------------------------------------------------------

export default function OrganizationDetailPage() {
  return (
    <PageRouteGate routeId="account.organization-detail">
      <OrganizationDetailInner />
    </PageRouteGate>
  );
}

function OrganizationDetailInner() {
  const expansionCopy = useExpansionCopy();
  const params = useParams<{ id: string }>();
  const orgId = params?.id ?? "";

  // ---- data state ----
  const [org, setOrg] = useState<Loadable<OrgResponse>>({ kind: "loading" });
  /**
   * PV-OD-003 — a SYSTEM organization (the one provisioned for a personal
   * workspace) is not offered the Enterprise organization-admin console, so
   * none of this page's doorways into it render.
   */
  const isSystemOrganization =
    org.kind === "ready" && org.data.organizationKind === "SYSTEM";
  const [members, setMembers] = useState<Loadable<MembersResponse>>({ kind: "loading" });
  const [workspaces, setWorkspaces] = useState<Loadable<WorkspacesResponse>>({ kind: "loading" });
  const [audit, setAudit] = useState<Loadable<AuditResponse>>({ kind: "loading" });
  const [pendingInvites, setPendingInvites] = useState<Loadable<PendingInvitesResponse>>({
    kind: "loading",
  });

  // Phase 4 (Enterprise Administration) dedup — the member/invite/audit
  // mutation state (row busy maps, invite modal, audit filter) moved to the
  // canonical admin tabs (admin/members, admin/audit). This page keeps only
  // the settings mutation + the read-only summary loads.

  // ---- settings form ----
  const [settingsName, setSettingsName] = useState("");
  const [settingsLegalName, setSettingsLegalName] = useState("");
  const [settingsLegalEmail, setSettingsLegalEmail] = useState("");
  const [settingsAddress, setSettingsAddress] = useState("");
  const [settingsTimezone, setSettingsTimezone] = useState("");
  const [settingsLogoUrl, setSettingsLogoUrl] = useState("");
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsSavedAt, setSettingsSavedAt] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Generic safe loader.
  // ---------------------------------------------------------------------------
  const safeFetch = useCallback(
    async <T,>(path: string): Promise<Loadable<T>> => {
      try {
        // Phase O-blockers / D-1 — apiFetch already returns parsed JSON.
        const data = (await apiFetch(path)) as T;
        return { kind: "ready", data };
      } catch (err: unknown) {
        const message = toSafeUserError(err, { message: "Failed to load." }).message;
        const status =
          typeof (err as { statusCode?: number }).statusCode === "number"
            ? ((err as { statusCode: number }).statusCode)
            : 0;
        return { kind: "error", message, status };
      }
    },
    [],
  );

  /**
   * PHASE 13 (NEW-064) — REVALIDATE WITHOUT UNMOUNTING WHAT ALREADY RENDERED.
   *
   * `fetchAll` used to reset every section to `{ kind: "loading" }`
   * unconditionally. Each section renders its list ONLY while `kind === "ready"`
   * (`{workspaces.kind === "loading" && <RowLoading />}`), so a refresh tore the
   * whole `<ul>` down and built it again from scratch.
   *
   * That destroyed component state the user had just produced. `fetchAll` is the
   * `onChanged` callback every lifecycle control calls after a SUCCESSFUL
   * mutation, and `OrgWorkspaceLifecycleControls` announces that success from its
   * own `notice` state inside a `role="status"` region — inside the list. So the
   * sequence was: mutate, set the announcement, refresh, unmount the
   * announcement. The region came back mounted and EMPTY, which means a screen
   * reader was told nothing at all about an action that suspended a workspace
   * and locked its members out.
   *
   * Keeping the previous `ready` data while revalidating fixes that for every
   * child at once, and removes the flash of skeleton a sighted user saw on each
   * refresh. A section that has NEVER loaded still shows its loading state — the
   * only thing that changes is that a reload of already-present data stops being
   * a teardown.
   */
  const revalidate = useCallback(
    <T,>(prev: Loadable<T>): Loadable<T> =>
      prev.kind === "ready" ? prev : { kind: "loading" },
    [],
  );

  const fetchAll = useCallback(async () => {
    if (!orgId) return;
    setOrg(revalidate);
    setMembers(revalidate);
    setWorkspaces(revalidate);
    setAudit(revalidate);
    setPendingInvites(revalidate);

    // Audit is read here for the summary tile + deep-link count only; the
    // filterable timeline + CSV export live on the canonical admin/audit tab.
    const [o, m, w, a, p] = await Promise.all([
      safeFetch<OrgResponse>(`/v1/orgs/${orgId}`),
      safeFetch<MembersResponse>(`/v1/orgs/${orgId}/members`),
      safeFetch<WorkspacesResponse>(`/v1/orgs/${orgId}/workspaces`),
      safeFetch<AuditResponse>(`/v1/orgs/${orgId}/audit-events`),
      safeFetch<PendingInvitesResponse>(`/v1/orgs/${orgId}/invites`),
    ]);
    setOrg(o);
    setMembers(m);
    setWorkspaces(w);
    setAudit(a);
    setPendingInvites(p);

    if (o.kind === "ready") {
      setSettingsName(o.data.name);
      setSettingsLegalName(o.data.legalName ?? "");
      setSettingsLegalEmail(o.data.legalEmail ?? "");
      setSettingsAddress(o.data.address ?? "");
      setSettingsTimezone(o.data.timezone ?? "");
      setSettingsLogoUrl(o.data.logoUrl ?? "");
    }
  }, [orgId, safeFetch, revalidate]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const callerRole: OrgRole | null = org.kind === "ready" ? org.data.callerRole : null;
  const canMutate = callerRole !== null && ROLE_RANK[callerRole] >= ROLE_RANK.ORG_ADMIN;

  // ---------------------------------------------------------------------------
  // Derived governance signals.
  // ---------------------------------------------------------------------------
  const roleTally = useMemo(() => {
    if (members.kind !== "ready") return null;
    const tally: Record<OrgRole, number> = {
      ORG_OWNER: 0,
      ORG_ADMIN: 0,
      ORG_SECURITY_ADMIN: 0,
      ORG_BILLING_ADMIN: 0,
      ORG_AUDITOR: 0,
      ORG_MEMBER: 0,
    };
    if (members.data.summary.byRole) return { ...tally, ...members.data.summary.byRole };
    for (const m of members.data.members) {
      tally[m.role] = (tally[m.role] ?? 0) + 1;
    }
    return tally;
  }, [members]);

  const pendingCount = pendingInvites.kind === "ready"
    ? pendingInvites.data.summary.totalPending
    : null;

  const lastAuditAt = audit.kind === "ready" && audit.data.events.length > 0
    ? audit.data.events[0]!.createdAt
    : null;

  // ---------------------------------------------------------------------------
  // Mutations. (Member/invite mutation lives on admin/members now; only the
  // org-profile Settings PATCH remains on this page.)
  // ---------------------------------------------------------------------------
  const submitSettings = useCallback(async () => {
    const name = settingsName.trim();
    if (!name) {
      setSettingsError("Name is required.");
      return;
    }
    setSettingsBusy(true);
    setSettingsError(null);
    try {
      const orNull = (s: string) => (s.trim() === "" ? null : s.trim());
      await apiFetch(`/v1/orgs/${orgId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          legalName: orNull(settingsLegalName),
          legalEmail: orNull(settingsLegalEmail),
          address: orNull(settingsAddress),
          timezone: orNull(settingsTimezone),
          logoUrl: orNull(settingsLogoUrl),
        }),
      });
      setSettingsSavedAt(new Date().toISOString());
      await fetchAll();
    } catch (err: unknown) {
      const message =
        toSafeUserError(err, { message: "Failed to save settings." }).message;
      setSettingsError(message);
    } finally {
      setSettingsBusy(false);
    }
  }, [
    orgId,
    settingsName,
    settingsLegalName,
    settingsLegalEmail,
    settingsAddress,
    settingsTimezone,
    settingsLogoUrl,
    fetchAll,
  ]);

  // ---------------------------------------------------------------------------
  // Leave organization (lifecycle Phase 1, 2026-07-16).
  //
  // Self-service departure for non-owners. The backend enforces the owner
  // guard (409 OWNERSHIP_TRANSFER_REQUIRED) and revokes workspace access in
  // the same transaction; on success we refresh the platform envelope (the
  // active workspace falls back to Personal) and return to the org list.
  // ---------------------------------------------------------------------------
  const router = useRouter();
  const { confirm } = useConfirmAction();
  const platformCtx = usePlatformContext();
  const [offerRefresh, setOfferRefresh] = useState(0);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  const leaveOrganization = useCallback(async () => {
    if (org.kind !== "ready" || leaveBusy) return;
    const ok = await confirm({
      title: expansionCopy.text(`Leave ${org.data.name}?`),
      description:
        expansionCopy.text("You will immediately lose access to this organization and its workspaces. Your past activity remains attributed to you in the organization's audit records. An owner or admin must re-invite you to return."),
      confirmLabel: expansionCopy.text("Leave organization"),
      tone: "danger",
      testId: "org-leave-confirm",
    });
    if (!ok) return;
    setLeaveBusy(true);
    setLeaveError(null);
    try {
      try {
        await apiFetch(`/v1/orgs/${orgId}/leave`, { method: "POST" });
      } catch (first) {
        // Closure 2 ("sem" item 2) — a payer is told they keep paying and must
        // confirm that before they go; nothing has changed yet.
        const f = first as { code?: string; body?: { error?: { code?: string } } };
        if ((f.body?.error?.code ?? f.code) !== "PAYER_OBLIGATION_ACKNOWLEDGEMENT_REQUIRED") throw first;
        const stillLeave = await confirm({
          title: expansionCopy.text("You still pay for this organization"),
          description:
            expansionCopy.text("Leaving ends your access, not your payments. You will keep being billed until you cancel the subscription in your own Billing page, or until a handover is arranged with your account manager. Leave anyway?"),
          confirmLabel: expansionCopy.text("Leave and keep paying"),
          tone: "danger",
          testId: "org-leave-payer-confirm",
        });
        if (!stillLeave) return;
        await apiFetch(`/v1/orgs/${orgId}/leave`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ acknowledgePayerObligation: true }),
        });
      }
      try {
        await platformCtx.refresh();
      } catch {
        /* envelope refresh is best-effort; navigation reloads it */
      }
      router.replace("/organizations");
    } catch (err) {
      const e = err as { body?: { error?: { code?: string; message?: string } } };
      if (e.body?.error?.code === "OWNERSHIP_TRANSFER_REQUIRED") {
        setLeaveError(
          e.body.error.message ??
            "You are the organization owner. Transfer ownership or close the organization before leaving.",
        );
      } else {
        setLeaveError(
          toSafeUserError(err, {
            message: "Could not leave the organization. Please try again.",
          }).message,
        );
      }
    } finally {
      setLeaveBusy(false);
    }
  }, [org, orgId, leaveBusy, confirm, platformCtx, router, expansionCopy]);

  // ---------------------------------------------------------------------------
  // Render.
  // ---------------------------------------------------------------------------
  const contextStrip =
    org.kind === "ready" ? (
      <>
        <Badge tone={roleBadgeTone(org.data.callerRole)} subtle>{expansionCopy.text("Your role · ")}{expansionCopy.text(ROLE_LABELS[org.data.callerRole])}
        </Badge>
        <span data-pill="status">
          <Badge tone="verified" subtle>
            {expansionCopy.text(identifierLabel(org.data.status))}
          </Badge>
        </span>
        <span style={{ fontSize: 12.5, color: "var(--ink-muted, #94a3b8)" }}>
          {org.data.summary.memberCount}{expansionCopy.text(" ")}{expansionCopy.text("member" + (org.data.summary.memberCount === 1 ? "" : "s"))}{expansionCopy.text(" ·")}{" "}
          {org.data.summary.workspaceCount}{expansionCopy.text(" ")}{expansionCopy.text("workspace" + (org.data.summary.workspaceCount === 1 ? "" : "s"))}
        </span>
        {(org.data.legalName || org.data.legalEmail) && (
          <span style={{ fontSize: 12, color: "var(--ink-muted, #94a3b8)" }}>
            {org.data.legalName ? expansionCopy.text(`Legal: ${org.data.legalName}`) : null}
            {org.data.legalName && org.data.legalEmail ? " · " : ""}
            {org.data.legalEmail ?? null}
          </span>
        )}
      </>
    ) : undefined;

  return (
    <PageShell
      data-phase-a-1b-organization-detail
      data-org-id={orgId}
      data-caller-role={callerRole ?? ""}
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Organization · Governance")}
          title={org.kind === "ready" ? org.data.name : expansionCopy.text("Organization")}
          subtitle={expansionCopy.text("Governance and identity tenant — members, roles, invites, audit timeline, and legal metadata. Workspace evidence access is managed separately.")}
          contextStrip={contextStrip}
          secondaryActions={
            <>
              <Link
                href="/organizations"
                data-action="breadcrumb-organizations"
                style={linkReset}
              >
                <Button variant="ghost" size="sm">{expansionCopy.text("← All organizations")}</Button>
              </Link>
              {org.kind === "ready" && (
                <Link
                  href="/workspaces"
                  data-action="cross-link-workspace-admin"
                  style={linkReset}
                >
                  <Button variant="secondary" size="sm">{expansionCopy.text("Workspace administration →")}</Button>
                </Link>
              )}
              {/* Leave — hidden for ORG_OWNER (must transfer or close first;
                  the backend enforces the same guard regardless). */}
              {org.kind === "ready" &&
                org.data.callerRole !== "ORG_OWNER" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void leaveOrganization()}
                    loading={leaveBusy}
                    disabled={leaveBusy}
                    data-action="leave-organization"
                  >{expansionCopy.text("Leave organization")}</Button>
                )}
            </>
          }
          primaryAction={
            org.kind === "ready" ? (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {/* PRO-T2-07 / PRO-T2-10 — never on a SYSTEM container (the server
                    refuses its Enterprise surfaces). */}
                {!isSystemOrganization &&
                  (org.data.callerRole === "ORG_OWNER" ||
                  org.data.callerRole === "ORG_ADMIN") && (
                  <Link
                    href={`/organizations/${org.data.organizationId}/setup`}
                    data-action="open-organization-setup"
                    data-org-id={org.data.organizationId}
                    style={linkReset}
                  >
                    <Button variant="enterprise" size="sm">{expansionCopy.text("Enterprise setup →")}</Button>
                  </Link>
                )}
                {org.data.organizationKind !== "SYSTEM" ? (
                  <Link
                    href={`/organizations/${org.data.organizationId}/admin`}
                    data-action="open-organization-admin"
                    data-org-id={org.data.organizationId}
                    style={linkReset}
                  >
                    <Button variant="primary" size="sm">{expansionCopy.text("Open Admin →")}</Button>
                  </Link>
                ) : null}
              </div>
            ) : undefined
          }
        />
      }
    >
      {/* ============================== HEADER STATES ====================== */}
      {leaveError ? (
        <div
          role="alert"
          data-section="leave-organization-error"
          style={{
            padding: "10px 12px",
            borderRadius: 10,
            border: "1px solid rgba(179,38,30,0.35)",
            background: "rgba(179,38,30,0.06)",
            color: "#8f1d16",
            fontSize: 13,
          }}
        >
          {leaveError}
        </div>
      ) : null}

      {org.kind === "loading" && (
        <SectionLoading dataSection="org-meta" />
      )}

      {org.kind === "error" && (
        <SectionError
          dataSection="org-meta"
          status={org.status}
          message={org.message}
          forbiddenMessage="You don’t have access to this organization."
        />
      )}

      {org.kind === "ready" && (
        <span data-section="org-meta" data-state="ready" hidden />
      )}

      {/* ====================== ONBOARDING NEXT STEPS ====================== */}
      {org.kind === "ready" &&
        !isSystemOrganization &&
        org.data.callerRole === "ORG_OWNER" &&
        org.data.summary.memberCount === 1 && (
          <Card
            variant="status"
            tone="governance"
            data-section="org-onboarding-next-steps"
            title={expansionCopy.text("Next steps for this organization")}
            subtitle={expansionCopy.text("Three steps that turn a single-owner organization into a shared one. Each one is recorded in the audit log.")}
          >
            <ol
              data-onboarding-steps
              style={{
                margin: 0,
                paddingLeft: "1.2rem",
                fontSize: 13.5,
                display: "grid",
                gap: 8,
              }}
            >
              <li data-onboarding-step="invite-first-member">
                <strong>{expansionCopy.text("Invite the first member.")}</strong>{expansionCopy.text(" Open")}{" "}
                <Link
                  href={`/organizations/${orgId}/admin/members`}
                  data-action="onboarding-open-admin-members"
                >{expansionCopy.text("Members in the Admin console")}</Link>{expansionCopy.text(", pick a role, and share the invitation link. Each invitation is recorded in the audit timeline.")}</li>
              <li data-onboarding-step="set-legal-metadata">
                <strong>{expansionCopy.text("Set legal metadata.")}</strong>{expansionCopy.text(" Fill name, legal name, and legal email in the ")}<strong>{expansionCopy.text("Settings")}</strong>{expansionCopy.text(" panel below so audit timeline events and exports carry your org’s identity. Each change is recorded in the audit timeline.")}</li>
              <li data-onboarding-step="bind-workspace">
                <strong>{expansionCopy.text("Bind a workspace.")}</strong>{expansionCopy.text(" Workspaces are where evidence and cases live. Create one in")}{" "}
                <Link
                  href="/workspaces"
                  data-action="onboarding-open-workspace-admin"
                >{expansionCopy.text("Workspace administration")}</Link>{expansionCopy.text("; the binding shows up in this org’s Workspaces panel below.")}</li>
            </ol>
          </Card>
        )}

      {/* ============================ OVERVIEW =============================== */}
      <section
        data-section="org-overview"
        style={{
          display: "grid",
          gap: 12,
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
        }}
      >
        <OverviewTile
          dataAttr="tile-governance"
          title={expansionCopy.text("Governance")}
          primary={
            org.kind === "ready"
              ? `${org.data.summary.memberCount} member${org.data.summary.memberCount === 1 ? "" : "s"}`
              : "—"
          }
          secondary={
            pendingCount === null
              ? "Loading pending invites…"
              : `${pendingCount} pending invite${pendingCount === 1 ? "" : "s"}`
          }
          footer={
            roleTally
              ? roleTallyShort(roleTally)
              : "Role distribution loading…"
          }
        />
        <OverviewTile
          dataAttr="tile-workspaces"
          title={expansionCopy.text("Workspaces")}
          primary={
            org.kind === "ready"
              ? `${org.data.summary.workspaceCount}`
              : "—"
          }
          secondary={
            workspaces.kind === "ready" && workspaces.data.summary.totalWorkspaces > 0
              ? workspaces.data.workspaces
                  .slice(0, 3)
                  .map((w) => w.name)
                  .join(", ")
              : "No workspaces bound to this organization yet."
          }
          footer={
            <Link
              href="/workspaces"
              data-action="overview-open-workspace-admin"
              style={tileLink}
            >{expansionCopy.text("Open in Workspace administration →")}</Link>
          }
        />
        <OverviewTile
          dataAttr="tile-billing"
          title={expansionCopy.text("Billing")}
          primary={
            workspaces.kind === "ready" &&
            workspaces.data.callerCanSeeBilling &&
            workspaces.data.workspaces.length > 0
              ? billingTileSummary(workspaces.data.workspaces)
              : "Workspace-scoped"
          }
          secondary={
            workspaces.kind === "ready" && workspaces.data.callerCanSeeBilling
              ? "Plan and seat usage for each workspace are shown below. Billing is managed per workspace."
              : "Plans, seats and add-ons are managed per workspace. Available to Admins, Owners and Billing admins."
          }
          footer={
            <Link
              href="/billing"
              data-action="overview-open-billing"
              style={tileLink}
            >{expansionCopy.text("Open billing →")}</Link>
          }
        />
        <OverviewTile
          dataAttr="tile-audit"
          title={expansionCopy.text("Audit")}
          primary={
            audit.kind === "ready"
              ? // PRO-T2-10 — `totalEvents` is the length of the returned page, not a total.
                `Latest ${audit.data.summary.totalEvents} event${audit.data.summary.totalEvents === 1 ? "" : "s"}`
              : audit.kind === "error" && audit.status === 403
                ? "Auditor-only"
                : "—"
          }
          secondary={
            lastAuditAt
              ? `Latest ${formatUtcAuditDateTime(lastAuditAt)}`
              : audit.kind === "ready"
                ? "No events recorded yet."
                : audit.kind === "error" && audit.status === 403
                  ? "Only auditors, admins and owners can see the audit log."
                  : "Loading…"
          }
        />
      </section>

      {/* ============================ SETTINGS =============================== */}
      <Card
        variant="admin"
        data-section="org-settings"
        title={expansionCopy.text("Settings")}
        subtitle={expansionCopy.text("Organization details. Requires the Organization admin role or higher.")}
      >
        {!canMutate && (
          <div data-state="forbidden" style={{ fontSize: 13, color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text("You don’t have permission to change settings. Ask an organization admin.")}</div>
        )}
        {canMutate && org.kind === "ready" && (
          <form
            data-form="org-settings"
            onSubmit={(e) => {
              e.preventDefault();
              void submitSettings();
            }}
            style={{ display: "grid", gap: 10, maxWidth: 540 }}
          >
            <label style={settingsLabel}>{expansionCopy.text("Name")}<input
                type="text"
                value={settingsName}
                onChange={(e) => setSettingsName(e.target.value)}
                required
                disabled={settingsBusy}
                maxLength={180}
                data-input="settings-name"
                style={modalInput}
              />
            </label>
            <label style={settingsLabel}>{expansionCopy.text("Legal name ")}<small style={{ opacity: 0.7 }}>{expansionCopy.text("(optional)")}</small>
              <input
                type="text"
                value={settingsLegalName}
                onChange={(e) => setSettingsLegalName(e.target.value)}
                disabled={settingsBusy}
                maxLength={180}
                data-input="settings-legal-name"
                style={modalInput}
              />
            </label>
            <label style={settingsLabel}>{expansionCopy.text("Legal email ")}<small style={{ opacity: 0.7 }}>{expansionCopy.text("(optional)")}</small>
              <input
                type="email"
                value={settingsLegalEmail}
                onChange={(e) => setSettingsLegalEmail(e.target.value)}
                disabled={settingsBusy}
                data-input="settings-legal-email"
                style={modalInput}
              />
            </label>
            <label style={settingsLabel}>{expansionCopy.text("Mailing address ")}<small style={{ opacity: 0.7 }}>{expansionCopy.text("(optional)")}</small>
              <input
                type="text"
                value={settingsAddress}
                onChange={(e) => setSettingsAddress(e.target.value)}
                disabled={settingsBusy}
                data-input="settings-address"
                style={modalInput}
              />
            </label>
            <label style={settingsLabel}>{expansionCopy.text("Timezone")}{" "}
              <small style={{ opacity: 0.7 }}>{expansionCopy.text("(IANA, e.g. America/Los_Angeles)")}</small>
              <input
                type="text"
                value={settingsTimezone}
                onChange={(e) => setSettingsTimezone(e.target.value)}
                disabled={settingsBusy}
                maxLength={64}
                data-input="settings-timezone"
                style={modalInput}
                spellCheck={false}
              />
            </label>
            <label style={settingsLabel}>{expansionCopy.text("Logo URL ")}<small style={{ opacity: 0.7 }}>{expansionCopy.text("(optional)")}</small>
              <input
                type="url"
                value={settingsLogoUrl}
                onChange={(e) => setSettingsLogoUrl(e.target.value)}
                disabled={settingsBusy}
                placeholder={expansionCopy.text("https://")}
                data-input="settings-logo-url"
                style={modalInput}
                spellCheck={false}
              />
            </label>
            {settingsError && (
              <div role="alert" data-state="error" style={modalErrorBox}>
                {settingsError}
              </div>
            )}
            {settingsSavedAt && !settingsError && (
              <div
                data-state="saved"
                style={{
                  padding: "0.5rem 0.65rem",
                  border: "1px solid var(--status-verified-border, #a7f3d0)",
                  borderRadius: 10,
                  fontSize: 12,
                  color: "var(--status-verified-fg, #065f46)",
                  background: "var(--status-verified-bg, #ecfdf5)",
                }}
              >{expansionCopy.text("Saved at ")}{formatUserTime(settingsSavedAt)}{expansionCopy.text(".")}</div>
            )}
            <div>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={settingsBusy}
                disabled={settingsBusy || !settingsName.trim()}
                data-action="submit-settings"
              >
                {settingsBusy ? expansionCopy.text("Saving…") : expansionCopy.text("Save settings")}
              </Button>
            </div>
          </form>
        )}
      </Card>

      {/* ===================== MEMBERS (canonical deep-link) ================= */}
      {/*
        Phase 4 (Enterprise Administration) dedup — the member roster,
        role-change, remove, invite, and pending-invite management surfaces
        that used to be embedded here now live ONLY on the canonical
        /organizations/:id/admin/members tab (the admin shell). This page
        keeps the org profile, overview, workspaces, and enterprise setup;
        member mutation is a single canonical surface, not two. The
        overview "Governance" tile above still surfaces the member + pending
        counts, so the at-a-glance signal is preserved; the deep-link below
        is the one place to act on them.
      */}
      <Card
        variant="summary"
        data-section="org-members-deeplink"
        header={
          <SectionHeader
            title={expansionCopy.text("Members & invites")}
            subtitle={expansionCopy.text("Managing members, roles, and pending invites moved to the Admin console — one canonical surface for member governance.")}
            right={
              isSystemOrganization ? undefined : (
                <Link
                  href={`/organizations/${orgId}/admin/members`}
                  data-action="open-admin-members"
                  style={linkReset}
                >
                  <Button variant="primary" size="sm">{expansionCopy.text("Manage members →")}</Button>
                </Link>
              )
            }
          />
        }
      >
        <div style={{ fontSize: 13, color: "var(--ink-secondary, #475569)" }}>
          {org.kind === "ready" ? (
            <>
              {org.data.summary.memberCount}{expansionCopy.text(" ")}{expansionCopy.text("member" + (org.data.summary.memberCount === 1 ? "" : "s"))}
              {pendingCount !== null ? (
                <>
                  {" · "}
                  {pendingCount}{expansionCopy.text(" pending ")}{expansionCopy.text("invite" + (pendingCount === 1 ? "" : "s"))}
                </>
              ) : null}
              {roleTally ? <>{expansionCopy.text(" · ")}{roleTallyShort(roleTally)}</> : null}
            </>
          ) : (
            expansionCopy.text("Loading member summary…")
          )}
        </div>
      </Card>

      {/* ============================ WORKSPACES ============================= */}
      <Card
        variant="summary"
        data-section="org-workspaces"
        header={
          <SectionHeader
            title={expansionCopy.text("Workspaces")}
            subtitle={expansionCopy.text("Operational evidence, cases, and reviewer queues live inside each workspace. Org-level membership does not grant workspace access — that is workspace-scoped.")}
            right={
              <Link
                href="/workspaces"
                data-action="workspaces-open-admin"
                style={linkReset}
              >
                <Button variant="secondary" size="sm">{expansionCopy.text("Workspace administration →")}</Button>
              </Link>
            }
          />
        }
      >
        {workspaces.kind === "loading" && <RowLoading />}
        {workspaces.kind === "error" && (
          <RowError
            status={workspaces.status}
            forbiddenMessage="You don’t have access to the workspace list."
          />
        )}
        {workspaces.kind === "ready" && (
          <ul
            data-state="ready"
            data-total-workspaces={workspaces.data.summary.totalWorkspaces}
            style={listResetStyle}
          >
            {workspaces.data.workspaces.length === 0 && (
              <li style={{ listStyle: "none" }}>
                <EmptyState
                  compact
                  title={expansionCopy.text("No workspaces bound to this organization.")}
                  purpose="Workspaces hold this organization’s evidence, cases, and reviewer queues. Bind one in Workspace administration to start capturing."
                  action={
                    <Link
                      href="/workspaces"
                      data-action="workspaces-empty-open-admin"
                      style={linkReset}
                    >
                      <Button variant="secondary" size="sm">{expansionCopy.text("Open Workspace administration →")}</Button>
                    </Link>
                  }
                />
              </li>
            )}
            {workspaces.data.workspaces.map((w) => (
              <li
                key={w.workspaceId}
                data-workspace-id={w.workspaceId}
                data-workspace-plan={w.billing?.plan ?? ""}
                data-workspace-billing-status={w.billing?.status ?? ""}
                data-workspace-over-seat={
                  w.billing?.overSeatLimit ? "true" : "false"
                }
                style={memberRowStyle}
              >
                <div style={{ minWidth: 0, flex: "1 1 auto" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      flexWrap: "wrap",
                    }}
                  >
                    <span style={{ fontWeight: 600 }}>{w.name}</span>
                    {w.isPersonal ? (
                      <Badge tone="neutral" subtle>{expansionCopy.text("personal")}</Badge>
                    ) : null}
                    {w.billing && (
                      <>
                        <span data-pill="workspace-plan">
                          <Badge tone="governance" subtle>
                            {planLabel(w.billing.plan)}
                          </Badge>
                        </span>
                        <span data-pill="workspace-billing-status">
                          <Badge
                            tone={
                              w.billing.status === "ACTIVE"
                                ? "verified"
                                : "pending"
                            }
                            subtle
                          >
                            {expansionCopy.text(workspaceBillingStatusLabel(w.billing.status))}
                          </Badge>
                        </span>
                        {w.billing.overSeatLimit && (
                          <span data-pill="workspace-over-seat">
                            <Badge tone="risk">{expansionCopy.text("OVER SEAT LIMIT")}</Badge>
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-muted, #94a3b8)" }}>{expansionCopy.text("Created ")}{formatUserDate(w.createdAt)}
                    {w.billing
                      ? expansionCopy.text(` · ${w.billing.includedSeats} included seat${w.billing.includedSeats === 1 ? "" : "s"}`)
                      : ""}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "flex-start", flexWrap: "wrap" }}>
                  <Link
                    href={`/teams/${w.workspaceId}`}
                    data-action="open-workspace"
                    data-workspace-id={w.workspaceId}
                    style={linkReset}
                  >
                    <Button variant="secondary" size="sm">{expansionCopy.text("Open workspace")}</Button>
                  </Link>
                  {/* Phase 4 §7.5 — reversible org-workspace suspension. */}
                  <OrgWorkspaceLifecycleControls
                    orgId={orgId}
                    workspaceId={w.workspaceId}
                    workspaceName={w.name}
                    isPersonal={w.isPersonal}
                    canManage={canMutate}
                    onChanged={fetchAll}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* ===================== AUDIT (canonical deep-link) ================== */}
      {/*
        Phase 4 (Enterprise Administration) dedup — the filterable audit
        timeline (event-type / actor / date filters + CSV export) now lives
        ONLY on the canonical /organizations/:id/admin/audit tab. The
        overview "Audit" tile above still surfaces the event count + latest
        timestamp; the deep-link below is the one place to browse + export.
      */}
      <Card
        variant="summary"
        data-section="org-audit-deeplink"
        header={
          <SectionHeader
            title={expansionCopy.text("Audit timeline")}
            subtitle={expansionCopy.text("Organization governance events moved to the Admin console, with event type, actor and date filters and CSV export. Requires the Auditor role or higher.")}
            right={
              isSystemOrganization ? undefined : (
                <Link
                  href={`/organizations/${orgId}/admin/audit`}
                  data-action="open-admin-audit"
                  style={linkReset}
                >
                  <Button variant="primary" size="sm">{expansionCopy.text("Open audit timeline →")}</Button>
                </Link>
              )
            }
          />
        }
      >
        <div style={{ fontSize: 13, color: "var(--ink-secondary, #475569)" }}>
          {audit.kind === "ready" ? (
            <>{expansionCopy.text("Latest ")}{audit.data.summary.totalEvents}{expansionCopy.text(" ")}{expansionCopy.text("event" + (audit.data.summary.totalEvents === 1 ? "" : "s"))}
              {lastAuditAt
                ? expansionCopy.text(` · latest ${formatUtcAuditDateTime(lastAuditAt)}`)
                : ""}
            </>
          ) : audit.kind === "error" && audit.status === 403 ? (
            expansionCopy.text("Only auditors, admins and owners can see the audit log.")
          ) : (
            expansionCopy.text("Loading audit summary…")
          )}
        </div>
      </Card>

      {/* ========================= SCOPE / HIERARCHY ========================== */}
      <Card
        variant="admin"
        data-section="org-scope-hierarchy"
        title={expansionCopy.text("Scope — what lives where")}
        subtitle={expansionCopy.text("The platform uses three tenancy scopes. Each one owns a specific category of operational data and a specific category of identity.")}
      >
        <div
          style={{
            display: "grid",
            gap: 10,
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            fontSize: 13,
          }}
        >
          <div data-scope="personal" style={scopeCard}>
            <div style={scopeTitle}>{expansionCopy.text("Personal Space")}</div>
            <div style={{ color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text("Private to you. Your own evidence, drafts, and integrations. Never shared. Lives outside any organization.")}</div>
          </div>
          <div data-scope="organization" style={scopeCard}>
            <div style={scopeTitle}>{expansionCopy.text("Organization (you are here)")}</div>
            <div style={{ color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text("Governance + identity tenant. Members, roles, invites, audit timeline, legal metadata. Does NOT grant workspace data access on its own.")}</div>
          </div>
          <div data-scope="workspace" style={scopeCard}>
            <div style={scopeTitle}>{expansionCopy.text("Workspace")}</div>
            <div style={{ color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text("Where the work happens: evidence, cases, reviewer queues, retention policy, plan and seats. Each workspace belongs to exactly one organization. Workspace roles are independent of organization role.")}</div>
          </div>
        </div>
      </Card>

      {/* ============================ DANGER ZONE ============================ */}
      <Card
        variant="status"
        tone="risk"
        data-section="org-danger-zone"
        title={expansionCopy.text("Organization lifecycle")}
        subtitle={expansionCopy.text("Owner-only, verified lifecycle actions. Non-owner members leave from the page header; owners must transfer ownership (or close the organization) first.")}
      >
        {/* NEW-RG-26-4 — a pending ownership offer, for its two parties only. */}
        <div style={{ marginBottom: 12 }}>
          <OrgOwnershipOffer
            orgId={orgId}
            orgName={org.kind === "ready" ? org.data.name : ""}
            viewerUserId={platformCtx.envelope?.user?.id ?? null}
            people={members.kind === "ready" ? members.data.members : []}
            refreshKey={offerRefresh}
            onAccepted={() => void fetchAll()}
          />
        </div>
        {/* PRO-CENZ-01 / GOV-015 (EP-0842..EP-0844) — the owner's offboarding
            export. Owner of a customer organization only, the routes' own
            gate; a SYSTEM organization has no Enterprise organization surface. */}
        {callerRole === "ORG_OWNER" && org.kind === "ready" && org.data.organizationKind === "CUSTOMER" ? (
          <div style={{ marginBottom: 16 }}>
            <OrgDataExportPanel orgId={orgId} />
          </div>
        ) : null}
        {/* Closure 2 ("sem" item 2) — who pays, explicitly (billing roles and the payer only). */}
        <div style={{ marginBottom: 12 }}>
          <OrgPayerPanel
            orgId={orgId}
            viewerUserId={platformCtx.envelope?.user?.id ?? null}
            refreshKey={offerRefresh}
          />
        </div>
        {callerRole === "ORG_OWNER" ? (
          <OrgLifecycleControls
            orgId={orgId}
            orgName={org.kind === "ready" ? org.data.name : ""}
            members={members.kind === "ready" ? members.data.members : []}
            onChanged={() => void fetchAll()}
            onOffered={() => setOfferRefresh((n) => n + 1)}
          />
        ) : (
          <div
            data-control="lifecycle-owner-only-note"
            style={{ fontSize: 13, color: "var(--ink-secondary, #475569)" }}
          >{expansionCopy.text("Ownership transfer, the organization data export and organization closure are available to the organization owner only. To leave this organization, use")}{" "}
            <strong>{expansionCopy.text("Leave organization")}</strong>{expansionCopy.text(" in the page header.")}</div>
        )}
      </Card>
    </PageShell>
  );
}

// ---------------------------------------------------------------------------
// Organization lifecycle controls (lifecycle Phase 6, 2026-07-17).
//
// Owner-only: (1) atomic ownership transfer to an existing member,
// (2) organization closure — typed phrase validated server-side, step-up,
// preflight blockers with stable codes, 7-day cancellation window.
// Frontend visibility is NOT authorization: every action re-checks
// ORG_OWNER + step-up on the backend.
// ---------------------------------------------------------------------------

type OrgClosureBlocker = { code: string; message: string; count: number };

type OrgClosureRequestRow = {
  id: string;
  status: string;
  blockersJson: string | null;
  requestedAtUtc: string;
  coolingOffEndsAtUtc: string | null;
  failureCode: string | null;
};

type OrgClosureState = {
  request: (OrgClosureRequestRow & { kind?: "CONTRACT_TERMINATION" | "SELF_SERVICE" }) | null;
  blockers: OrgClosureBlocker[];
  confirmationPhrase: string;
  coolingOffDays: number;
  /** A contract ends through the account manager, not this panel (PROV-014). */
  contractManaged?: boolean;
};

const ORG_CLOSURE_STATUS_LABEL: Record<string, string> = {
  BLOCKED: "Blocked — action needed",
  COOLING_OFF: "Scheduled — cancellation window open",
  SCHEDULED: "Scheduled",
  PROCESSING: "Closing…",
  COMPLETED: "Closed",
  CANCELLED: "Cancelled",
  FAILED: "Failed",
};

function OrgLifecycleControls({
  orgId,
  orgName,
  members,
  onChanged,
  onOffered,
}: {
  orgId: string;
  orgName: string;
  members: MembersResponse["members"];
  onChanged: () => void;
  /** NEW-RG-26-4 — an offer was made; the offer panel re-reads. */
  onOffered?: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const { confirm } = useConfirmAction();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // ---- transfer ----
  const [targetUserId, setTargetUserId] = useState("");
  /*
   * CAP-10 — the member list is paged, so the picker cannot hold every member.
   * With no search it offers the page the organization page already read; a
   * search asks the paged API (`q`) across the whole organization, so any
   * member of an organization of any size can be chosen. The chosen member is
   * kept even when a later search no longer lists them.
   */
  type MemberOption = MembersResponse["members"][number];
  const [memberQuery, setMemberQuery] = useState("");
  const [searchHits, setSearchHits] = useState<MemberOption[] | null>(null);
  const [chosen, setChosen] = useState<MemberOption | null>(null);
  useEffect(() => {
    const q = memberQuery.trim();
    if (!q) {
      setSearchHits(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      void (async () => {
        try {
          const res = (await apiFetch(
            `/v1/orgs/${orgId}/members?q=${encodeURIComponent(q)}&limit=50`,
          )) as { members: MemberOption[] };
          if (live) setSearchHits(res.members);
        } catch {
          if (live) setSearchHits([]);
        }
      })();
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [memberQuery, orgId]);
  const eligibleTargets = useMemo(() => {
    const listed = (searchHits ?? members).filter((m) => m.role !== "ORG_OWNER");
    return chosen && !listed.some((m) => m.userId === chosen.userId) ? [chosen, ...listed] : listed;
  }, [searchHits, members, chosen]);
  const hasOtherMembers = members.some((m) => m.role !== "ORG_OWNER") || memberQuery.trim() !== "";

  // ---- closure ----
  const [closure, setClosure] = useState<OrgClosureState | null>(null);
  const [phrase, setPhrase] = useState("");
  const [showClosureForm, setShowClosureForm] = useState(false);

  // ---- shared step-up prompt ----
  const [stepUpFor, setStepUpFor] = useState<null | "transfer" | "closure">(null);
  const [stepUpMethods, setStepUpMethods] = useState<StepUpMethods>(["reauth"]);
  const [stepUpMsg, setStepUpMsg] = useState("");

  const reloadClosure = useCallback(async () => {
    try {
      const res = (await apiFetch(`/v1/orgs/${orgId}/closure`)) as OrgClosureState;
      setClosure(res);
    } catch {
      setClosure(null);
    }
  }, [orgId]);
  useEffect(() => {
    void reloadClosure();
  }, [reloadClosure]);

  const transferOwnership = useCallback(
    async (proof?: StepUpProof) => {
      if (!targetUserId) return;
      if (!proof) {
        const target = eligibleTargets.find((m) => m.userId === targetUserId);
        const ok = await confirm({
          title: expansionCopy.text(`Offer ownership of ${orgName}?`),
          description: expansionCopy.text(`${
            target?.displayName ?? target?.email ?? "The selected member"
          } is offered ownership. Nothing changes until they accept with their own verification; then they become the organization owner and you become an admin. Billing ownership does not move: the organization keeps its current billing owner. The offer is open for 7 days and you can withdraw it.`),
          confirmLabel: expansionCopy.text("Send offer"),
          tone: "danger",
          testId: "org-transfer-confirm",
        });
        if (!ok) return;
      }
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        await apiFetch(`/v1/orgs/${orgId}/transfer-ownership`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            targetUserId,
            ...(proof ? { stepUp: proof } : {}),
          }),
        });
        setStepUpFor(null);
        setNotice("Offer sent. Ownership changes only when the member accepts.");
        onOffered?.();
        onChanged();
      } catch (err) {
        const su = extractStepUp(err);
        if (su) {
          setStepUpFor("transfer");
          setStepUpMethods(su.methods);
          setStepUpMsg(su.message);
          return;
        }
        const e = err as { body?: { error?: { code?: string } } };
        const code = e.body?.error?.code;
        if (code === "target_not_member") {
          setError("The selected user is no longer a member of this organization.");
        } else if (code === "OWNER_TARGET_NOT_ACTIVE") {
          setError("Only an active member can be offered ownership.");
        } else if (code === "closure_in_progress") {
          setError("A closure request for this organization is open. Cancel it before transferring ownership.");
        } else if (code === "owner_required") {
          setError("Only the organization owner can transfer ownership.");
        } else {
          setError(
            toSafeUserError(err, { message: "Could not transfer ownership." }).message,
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [targetUserId, eligibleTargets, confirm, orgName, orgId, onChanged, onOffered, expansionCopy],
  );

  const requestClosure = useCallback(
    async (proof?: StepUpProof) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        await apiFetch(`/v1/orgs/${orgId}/closure`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            confirmation: phrase,
            ...(proof ? { stepUp: proof } : {}),
          }),
        });
        setStepUpFor(null);
        setShowClosureForm(false);
        setPhrase("");
        await reloadClosure();
      } catch (err) {
        const su = extractStepUp(err);
        if (su) {
          setStepUpFor("closure");
          setStepUpMethods(su.methods);
          setStepUpMsg(su.message);
          return;
        }
        const e = err as { body?: { error?: { code?: string; message?: string } } };
        const code = e.body?.error?.code;
        if (code === "closure_blocked") {
          setError("Closure is blocked — resolve the listed items and try again.");
          await reloadClosure();
        } else if (code === "confirmation_mismatch") {
          setError(e.body?.error?.message ?? "The confirmation phrase does not match.");
        } else if (code === "closure_request_active") {
          setError("A closure request for this organization is already open.");
          await reloadClosure();
        } else {
          setError(
            toSafeUserError(err, { message: "Could not request closure." }).message,
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [orgId, phrase, reloadClosure],
  );

  const cancelClosure = useCallback(
    async (requestId: string) => {
      setBusy(true);
      setError(null);
      try {
        await apiFetch(`/v1/orgs/${orgId}/closure/${requestId}/cancel`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
        await reloadClosure();
      } catch (err) {
        setError(
          toSafeUserError(err, { message: "Could not cancel the request." }).message,
        );
      } finally {
        setBusy(false);
      }
    },
    [orgId, reloadClosure],
  );

  const req = closure?.request ?? null;
  const openClosure =
    req !== null &&
    ["REQUESTED", "BLOCKED", "COOLING_OFF", "SCHEDULED", "PROCESSING"].includes(
      req.status,
    );
  const phraseExpected = closure?.confirmationPhrase ?? "close this organization";

  return (
    <div style={{ display: "grid", gap: 16, fontSize: 13 }}>
      {/* ------------------------- Transfer ownership ------------------------- */}
      <div data-control="transfer-ownership">
        <strong>{expansionCopy.text("Transfer ownership.")}</strong>{" "}
        <span style={{ color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text("The new owner must already be a member and must accept the offer with their own verification. When they accept you become an admin; the organization is never left without an owner. Billing ownership does not move with it.")}</span>
        {!hasOtherMembers ? (
          <p style={{ margin: "6px 0 0", color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text("No other members yet — invite a member before transferring ownership.")}</p>
        ) : (
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <input
              type="search"
              value={memberQuery}
              onChange={(e) => setMemberQuery(e.target.value)}
              placeholder={expansionCopy.text("Search members")}
              aria-label={expansionCopy.text("Search members for the new owner")}
              data-control="transfer-ownership-search"
              autoComplete="off"
              style={{
                fontSize: 13,
                padding: "6px 10px",
                borderRadius: 8,
                border: "1px solid var(--border-default, rgba(15,23,42,0.15))",
                minWidth: 200,
              }}
            />
            <AppListbox
              value={targetUserId}
              options={[
                { value: "", label: filterOptionLabel("Select the new owner…", expansionCopy.locale) },
                ...eligibleTargets.map((m) => ({ value: m.userId, label: m.displayName ?? m.email ?? m.userId })),
              ]}
              onChange={(next) => {
                setTargetUserId(next);
                setChosen(eligibleTargets.find((m) => m.userId === next) ?? null);
              }}
              ariaLabel={expansionCopy.text("New owner")}
              style={{ width: "auto", minWidth: 220, maxWidth: "100%" }}
              triggerProps={{ "data-control": "transfer-ownership-target" }}
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void transferOwnership()}
              loading={busy}
              disabled={busy || !targetUserId}
              data-action="transfer-ownership"
            >{expansionCopy.text("Offer ownership")}</Button>
          </div>
        )}
      </div>

      {/* ------------------------- Close organization ------------------------- */}
      <div data-control="close-organization">
        <strong>{expansionCopy.text("Close organization.")}</strong>{" "}
        <span style={{ color: "var(--ink-secondary, #475569)" }}>
          {closure?.contractManaged
            ? expansionCopy.text("This organization is under contract, so closing it is arranged with your account manager.")
            : expansionCopy.text(`Archives the organization after a ${closure?.coolingOffDays ?? 7}-day cancellation window. Workspace access and machine credentials are revoked; evidence is never deleted by closure — it stays governed by retention and legal-hold rules.`)}
        </span>

        {req?.kind === "CONTRACT_TERMINATION" && openClosure ? (
          <p style={{ margin: "6px 0 0" }} data-org-closure-status="CONTRACT_TERMINATION">{expansionCopy.text("Your contract is ending")}{req.coolingOffEndsAtUtc ? expansionCopy.text(` and this organization closes on ${formatUserDate(req.coolingOffEndsAtUtc)}`) : ""}{expansionCopy.text(". Export what you need before then, and contact your account manager with any questions.")}</p>
        ) : closure?.contractManaged ? null : openClosure && req ? (
          <div className="mt-2" data-org-closure-status={req.status}>
            <p style={{ margin: "6px 0 0" }}>
              {ORG_CLOSURE_STATUS_LABEL[req.status] ?? expansionCopy.text(identifierLabel(req.status))}
              {req.status === "COOLING_OFF" && req.coolingOffEndsAtUtc
                ? expansionCopy.text(` — closes after ${formatUserDate(req.coolingOffEndsAtUtc)} unless cancelled.`)
                : ""}
            </p>
            {req.status === "BLOCKED" && req.blockersJson ? (
              <ul style={{ margin: "6px 0 0", paddingLeft: 18, color: "var(--ink-secondary, #475569)" }}>
                {(JSON.parse(req.blockersJson) as OrgClosureBlocker[]).map((b) => (
                  <li key={b.code}>{b.message}</li>
                ))}
              </ul>
            ) : null}
            {["REQUESTED", "BLOCKED", "COOLING_OFF", "SCHEDULED"].includes(req.status) ? (
              <div style={{ marginTop: 8 }}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void cancelClosure(req.id)}
                  loading={busy}
                  disabled={busy}
                  data-action="cancel-organization-closure"
                >{expansionCopy.text("Cancel closure request")}</Button>
              </div>
            ) : null}
          </div>
        ) : (
          <>
            {(closure?.blockers.length ?? 0) > 0 ? (
              <ul
                data-org-closure-blockers
                style={{ margin: "6px 0 0", paddingLeft: 18, color: "var(--ink-secondary, #475569)" }}
              >
                {closure!.blockers.map((b) => (
                  <li key={b.code}>{b.message}</li>
                ))}
              </ul>
            ) : null}
            {!showClosureForm ? (
              <div style={{ marginTop: 8 }}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowClosureForm(true)}
                  disabled={busy}
                  data-action="open-organization-closure"
                >{expansionCopy.text("Close this organization…")}</Button>
              </div>
            ) : (
              <div style={{ marginTop: 8 }} data-org-closure-form>
                <label
                  htmlFor="org-closure-confirm"
                  style={{ display: "block", marginBottom: 6, color: "var(--ink-secondary, #475569)" }}
                >{expansionCopy.text("Type ")}<strong>{phraseExpected}</strong>{expansionCopy.text(" to confirm.")}</label>
                <input
                  id="org-closure-confirm"
                  type="text"
                  value={phrase}
                  onChange={(e) => setPhrase(e.target.value)}
                  autoComplete="off"
                  style={{
                    fontSize: 13,
                    padding: "6px 10px",
                    borderRadius: 8,
                    border: "1px solid var(--border-default, rgba(15,23,42,0.15))",
                    width: "100%",
                    maxWidth: 340,
                  }}
                />
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => void requestClosure()}
                    loading={busy}
                    disabled={
                      busy || phrase.trim().toLowerCase() !== phraseExpected
                    }
                    data-action="request-organization-closure"
                  >{expansionCopy.text("Request closure")}</Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setShowClosureForm(false);
                      setPhrase("");
                      setError(null);
                    }}
                    disabled={busy}
                  >{expansionCopy.text("Keep the organization")}</Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {stepUpFor ? (
        <StepUpVerify
          title={
            stepUpFor === "transfer"
              ? expansionCopy.text("Confirm offering ownership of this organization.")
              : expansionCopy.text("Confirm closing this organization.")
          }
          methods={stepUpMethods}
          initialError={stepUpMsg}
          busy={busy}
          onSubmit={(proof) =>
            stepUpFor === "transfer"
              ? void transferOwnership(proof)
              : void requestClosure(proof)
          }
          onCancel={() => {
            setStepUpFor(null);
            setStepUpMsg("");
          }}
        />
      ) : null}

      {error ? (
        <div
          role="alert"
          style={{
            borderRadius: 8,
            border: "1px solid rgba(179,38,30,0.35)",
            background: "rgba(179,38,30,0.06)",
            color: "#8f1d16",
            padding: "8px 12px",
            fontSize: 12,
          }}
        >
          {expansionCopy.text(error)}
        </div>
      ) : null}
      {notice ? (
        <div
          style={{
            borderRadius: 8,
            border: "1px solid rgba(47,125,91,0.35)",
            background: "rgba(47,125,91,0.07)",
            color: "#215e44",
            padding: "8px 12px",
            fontSize: 12,
          }}
        >
          {notice}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Presentation helpers (inline; intentionally not extracted in A.1B).
// ---------------------------------------------------------------------------

function roleTallyShort(t: Record<OrgRole, number>): string {
  const parts: string[] = [];
  for (const r of ALL_ROLES) {
    if (t[r] > 0) parts.push(`${t[r]} ${ROLE_LABELS[r]}`);
  }
  return parts.length === 0 ? "—" : parts.join(" · ");
}

/**
 * Compact one-line plan summary for the overview Billing tile.
 * Tallies workspaces per plan and reports the dominant one (or
 * "Mixed plans" when more than one plan is in play).
 */
function billingTileSummary(
  workspaces: ReadonlyArray<{ billing?: WorkspaceBilling }>,
): string {
  const planCounts = new Map<string, number>();
  let overLimitCount = 0;
  for (const w of workspaces) {
    if (!w.billing) continue;
    planCounts.set(w.billing.plan, (planCounts.get(w.billing.plan) ?? 0) + 1);
    if (w.billing.overSeatLimit) overLimitCount += 1;
  }
  if (planCounts.size === 0) return "—";
  const overSuffix =
    overLimitCount > 0
      ? ` · ${overLimitCount} over seat limit`
      : "";
  if (planCounts.size === 1) {
    const [plan, count] = planCounts.entries().next().value as [string, number];
    return `${count}× ${plan}${overSuffix}`;
  }
  return `Mixed plans${overSuffix}`;
}

function OverviewTile({
  dataAttr,
  title,
  primary,
  secondary,
  footer,
}: {
  dataAttr: string;
  title: string;
  primary: React.ReactNode;
  secondary: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <Card variant="summary" padding="compact" data-tile={dataAttr}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 4,
          minHeight: 108,
        }}
      >
        <div
          style={{
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: "var(--ink-muted, #94a3b8)",
          }}
        >
          {title}
        </div>
        <div
          style={{
            fontSize: 18,
            fontWeight: 650,
            color: "var(--ink-primary, #0f172a)",
          }}
        >
          {primary}
        </div>
        <div style={{ fontSize: 12.5, color: "var(--ink-secondary, #475569)" }}>
          {secondary}
        </div>
        {footer && <div style={{ marginTop: "auto", paddingTop: 6 }}>{footer}</div>}
      </div>
    </Card>
  );
}

function SectionHeader({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  return (
    <header
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 12,
        marginBottom: "0.5rem",
        flexWrap: "wrap",
      }}
    >
      <div style={{ minWidth: 0 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>{title}</h2>
        {subtitle && (
          <div style={{ fontSize: 12, opacity: 0.7, marginTop: 2 }}>
            {subtitle}
          </div>
        )}
      </div>
      {right}
    </header>
  );
}

function SectionLoading({ dataSection }: { dataSection: string }) {
  const expansionCopy = useExpansionCopy();
  return (
    <Card
      variant="summary"
      data-section={dataSection}
      data-state="loading"
      style={{ opacity: 0.75 }}
    >{expansionCopy.text("Loading…")}</Card>
  );
}

function SectionError({
  dataSection,
  status,
  message,
  forbiddenMessage,
}: {
  dataSection: string;
  status: number;
  message: string;
  forbiddenMessage: string;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <Card
      variant="status"
      tone="risk"
      data-section={dataSection}
      data-state="error"
      role="alert"
    >
      <strong>{expansionCopy.text("Couldn’t load.")}</strong>
      <div style={{ fontSize: 13, marginTop: 4 }}>
        {status === 403
          ? forbiddenMessage
          : expansionCopy.text(message)}
      </div>
    </Card>
  );
}

function RowLoading() {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-state="loading" style={{ opacity: 0.7, fontSize: 13 }}>{expansionCopy.text("Loading…")}</div>
  );
}

function RowError({
  status,
  forbiddenMessage,
}: {
  status: number;
  forbiddenMessage: string;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-state="error" style={{ fontSize: 13, color: "var(--ink-secondary, #475569)" }}>
      {status === 403 ? forbiddenMessage : expansionCopy.text("Couldn’t load.")}
    </div>
  );
}

// Map an org role to a semantic Badge tone for the header context strip.
function roleBadgeTone(role: OrgRole): BadgeTone {
  switch (role) {
    case "ORG_OWNER":
    case "ORG_ADMIN":
      return "governance";
    case "ORG_SECURITY_ADMIN":
      return "risk";
    case "ORG_BILLING_ADMIN":
      return "pending";
    case "ORG_AUDITOR":
      return "verified";
    case "ORG_MEMBER":
    default:
      return "neutral";
  }
}

// ---- shared styles ----

const listResetStyle: React.CSSProperties = {
  listStyle: "none",
  padding: 0,
  margin: 0,
};

const memberRowStyle: React.CSSProperties = {
  padding: "10px 0",
  borderBottom: "1px solid var(--border-subtle, rgba(15,23,42,0.06))",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  flexWrap: "wrap",
};

const settingsLabel: React.CSSProperties = {
  display: "block",
  fontSize: 13,
  color: "var(--ink-secondary, #475569)",
};

const modalInput: React.CSSProperties = {
  display: "block",
  width: "100%",
  marginTop: 4,
  padding: "0.5rem 0.6rem",
  border: "1px solid var(--border-default, rgba(15,23,42,0.09))",
  borderRadius: 10,
  background: "var(--surface-card, #ffffff)",
  color: "var(--ink-primary, #0f172a)",
  fontSize: 13,
};

const modalErrorBox: React.CSSProperties = {
  marginTop: 8,
  padding: "0.5rem 0.65rem",
  border: "1px solid var(--status-risk-border, #fecaca)",
  borderRadius: 10,
  fontSize: 13,
  color: "var(--status-risk-fg, #991b1b)",
  background: "var(--status-risk-bg, #fef2f2)",
};

const linkReset: React.CSSProperties = {
  textDecoration: "none",
  flexShrink: 0,
};

const tileLink: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "var(--enterprise-accent, #7C3AED)",
  textDecoration: "none",
};

const scopeCard: React.CSSProperties = {
  padding: "0.75rem 0.85rem",
  border: "1px solid var(--border-default, rgba(15,23,42,0.09))",
  borderRadius: "var(--radius-card, 14px)",
  background: "var(--surface-card, #ffffff)",
  display: "flex",
  flexDirection: "column",
  gap: 4,
};

const scopeTitle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: 0.4,
  textTransform: "uppercase",
  color: "var(--ink-primary, #0f172a)",
};
