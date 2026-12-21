"use client";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";

/**
 * Phase 32.8E — Enterprise Workspace Administration panel.
 *
 * Replaces the previous "team list" page. Renders workspace
 * overview, access/roles, role-permission matrix, governance
 * snapshot, integrations posture, billing/seat awareness, and
 * operational accountability — all from `/v1/teams/workspace-admin`.
 *
 * Hard rules:
 *   - Browse is side-effect-free. The aggregator emits no audit.
 *     The existing audited /v1/teams + /v1/teams/:id endpoints
 *     remain authoritative for "viewed-team" telemetry and for
 *     mutation actions (invite, role change, etc.) — this panel
 *     reads the workspace admin envelope only.
 *   - Personal workspace shows account-scope copy, not broken
 *     team admin widgets.
 *   - Viewer role hides invite/admin mutation CTAs.
 *   - Backend authorization remains authoritative.
 */

import { planLabel } from "../../lib/labels/adminPlatformLabels";
import { identifierLabel } from "@proovra/shared";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { apiFetch } from "../../lib/api";
import {
  useActiveSpaceId,
  usePlatformContext,
} from "../../lib/platform-context";
import type { WorkspaceAdminEnvelope } from "./types";
import { WorkspaceAuditTab } from "./WorkspaceAuditTab";
import { TeamPermissionMatrix } from "../../app/(app)/teams/[id]/components/TeamPermissionMatrix";
import { humaniseCode } from "../../lib/ots-presentation";

// CR1.6 — The legacy `no_workspace` LoadState branch was removed.
// PageRouteGate (admin.teams) gates access to this surface before
// render; an envelope-less / non-team actor never reaches this
// component. The previous `ShellNoWorkspace` render was unreachable
// dead code and has been deleted.
type LoadState =
  | { status: "loading" }
  | { status: "ready"; envelope: WorkspaceAdminEnvelope }
  | { status: "auth_error"; code: "auth_required" | "permission_denied" }
  | { status: "not_found" }
  | { status: "unavailable"; message: string };

type TabKey =
  | "overview"
  | "access"
  | "permissions"
  | "governance"
  | "integrations"
  | "billing"
  | "accountability"
  | "audit";

export function WorkspaceAdminPanel() {
  const expansionCopy = useExpansionCopy();
  const ctx = usePlatformContext();
  // Phase 38.13 — migrated off the legacy workspace-gate hook. The
  // /teams page already wraps in <PageRouteGate routeId="admin.teams">
  // (NONE active-space), so by the time this component renders the
  // envelope is hydrated and the user has TEAM_VIEW capability. We
  // read the active-space id directly; loading is a transient state.
  const teamId = useActiveSpaceId();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [tab, setTab] = useState<TabKey>("overview");

  const load = useCallback(async () => {
    if (!teamId) return;
    setState({ status: "loading" });
    try {
      const envelope = (await apiFetch(
        `/v1/teams/workspace-admin?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      )) as WorkspaceAdminEnvelope;
      setState({ status: "ready", envelope });
    } catch (err) {
      const e = err as { message?: string; statusCode?: number };
      if (e.statusCode === 404) setState({ status: "not_found" });
      else if (e.statusCode === 401)
        setState({ status: "auth_error", code: "auth_required" });
      else if (e.statusCode === 403)
        setState({ status: "auth_error", code: "permission_denied" });
      else
        setState({
          status: "unavailable",
          message: toSafeUserError(e, { message: "Unable to load workspace administration." }).message,
        });
    }
  }, [teamId]);

  useEffect(() => {
    if (!teamId) {
      // Envelope still hydrating — render the loading shell. The
      // canonical PageRouteGate wrapper on /teams already short-
      // circuits non-loading "no workspace" cases with the structured
      // recovery panel; if we get here with a null teamId it is
      // transient.
      setState({ status: "loading" });
      return;
    }
    void load();
  }, [teamId, load]);

  if (state.status === "loading") return <ShellLoading />;
  if (state.status === "auth_error") return <ShellAuthError code={state.code} />;
  if (state.status === "not_found") return <ShellNotFound />;
  if (state.status === "unavailable")
    return <ShellUnavailable message={state.message} />;

  const env = state.envelope;
  // Phase 32.8 Foundation cleanup — capability-derived visibility.
  const isTeam = ctx.envelope?.flags.isTeamWorkspace === true;
  const canManage = ctx.can("TEAM_MANAGE");

  const tabs: Array<{ key: TabKey; label: string; visible: boolean }> = [
    { key: "overview", label: "Overview", visible: true },
    { key: "access", label: "Access & Roles", visible: true },
    { key: "permissions", label: "Role Matrix", visible: true },
    // PRO-T1C-02 (WS-ENT) — a section the server does not project to this
    // role (not_applicable: no billing.read / integration / governance read)
    // has no tab. An older API projects every section: unchanged.
    { key: "governance", label: "Governance Snapshot", visible: isTeam && env.sections.governanceSnapshot.status !== "not_applicable" },
    { key: "integrations", label: "Integrations", visible: isTeam && env.sections.integrationsPosture.status !== "not_applicable" },
    { key: "billing", label: "Billing & Seats", visible: env.sections.billing.status !== "not_applicable" },
    { key: "accountability", label: "Operational Accountability", visible: isTeam },
    // PHASE 11 §6 — the canonical tenant-audit query/export surface. The
    // server enforces audit.read/audit.export on the PROVEN workspace; the
    // tab is shown to managers but authorization is decided server-side.
    { key: "audit", label: "Audit", visible: canManage },
  ];

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-page" data-workspace-admin data-workspace-id={env.workspace.id}>
      <header className="cc-page-header">
        <div>
          <div className="cc-kicker">{expansionCopy.text("Workspace Administration")}</div>
          <h1 className="cc-title">{env.workspace.name}</h1>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-subtitle">
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-workspace-scope={env.workspace.scope}>
              {expansionCopy.text(env.workspace.scope === "SINGLE_OCCUPANT"
                ? "Personal workspace"
                : `Workspace · ${env.workspace.memberCount} members · ${env.workspace.adminCount} admins`)}
            </span>
            {expansionCopy.text(" · ")}
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-workspace-role={env.workspace.role}>{expansionCopy.text("Role: ")}{expansionCopy.text(identifierLabel(env.workspace.role))}
            </span>
            {expansionCopy.text(env.workspace.pendingInviteCount > 0 ? (
              <>
                {expansionCopy.text(" · ")}
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
                  {env.workspace.pendingInviteCount}{expansionCopy.text(" pending invite")}{expansionCopy.text(env.workspace.pendingInviteCount === 1 ? "" : "s")}
                </span>
              </>
            ) : null)}
          </p>
        </div>
        <div className="cc-meta">
          {/* COMMERCIAL TRUTH CLOSURE — the SERVER-resolved effective plan.
              `persistedBillingPlan` is on the envelope for diagnostics and is
              deliberately not rendered: on a Personal Workspace it is always
              FREE regardless of what the owner pays. */}
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-workspace-plan={env.workspace.effectivePlan}>{expansionCopy.text("Plan: ")}{expansionCopy.text(humaniseCode(env.workspace.effectivePlan))}
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-workspace-billing-status={env.workspace.billingStatus}>{expansionCopy.text("Billing: ")}{expansionCopy.text(humaniseCode(env.workspace.billingStatus))}
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} title={env.generatedAt}>{expansionCopy.text("Refreshed ")}{expansionCopy.text(relTime(env.generatedAt))}
          </span>
        </div>
      </header>

      <nav className="app-tabs" role="tablist" aria-label={expansionCopy.text("Workspace admin tabs")}>
        {expansionCopy.text(tabs
          .filter((t) => t.visible)
          .map((t) => (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={`app-tab ${tab === t.key ? "is-active" : ""}`}
              onClick={() => setTab(t.key)}
              data-workspace-admin-tab={t.key}
            >
              {expansionCopy.text(t.label)}
            </button>
          )))}
      </nav>

      {expansionCopy.text(tab === "overview" && (
        <OverviewTab env={env} isTeam={isTeam} canManage={canManage} />
      ))}
      {expansionCopy.text(tab === "access" && <AccessTab env={env} canManage={canManage} />)}
      {expansionCopy.text(tab === "permissions" && <RoleMatrixTab currentRole={env.workspace.role} />)}
      {expansionCopy.text(tab === "governance" && isTeam && <GovernanceSnapshotTab env={env} />)}
      {expansionCopy.text(tab === "integrations" && isTeam && (
        <IntegrationsPostureTab env={env} canManage={canManage} />
      ))}
      {expansionCopy.text(tab === "billing" && <BillingTab env={env} canManage={canManage} />)}
      {expansionCopy.text(tab === "accountability" && isTeam && (
        <AccountabilityTab env={env} />
      ))}
      {tab === "audit" && <WorkspaceAuditTab teamId={env.workspace.id} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Overview tab
// ---------------------------------------------------------------------------

function OverviewTab({
  env,
  isTeam,
  canManage,
}: {
  env: WorkspaceAdminEnvelope;
  isTeam: boolean;
  canManage: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const ov = env.sections.overview;
  if (ov.status !== "ok" || !ov.data) {
    return (
      <section className="cc-section" data-tab-body="overview">
        <header className="cc-section-header">
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Overview")}</h2>
        </header>
        <SectionNote status={ov.status} kind="overview" />
      </section>
    );
  }
  const d = ov.data;
  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-section" data-tab-body="overview">
      <header className="cc-section-header">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Overview")}</h2>
      </header>
      <div className="cc-tile-grid" data-workspace-overview-tiles>
        <div className="cc-tile" data-workspace-overview-key="members">
          <span className="cc-tile-value">{env.workspace.memberCount}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Members")}</span>
        </div>
        <div className="cc-tile" data-workspace-overview-key="admins">
          <span className="cc-tile-value">{env.workspace.adminCount}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Admins / Owner")}</span>
        </div>
        <div className="cc-tile" data-workspace-overview-key="invites">
          <span className="cc-tile-value">
            {env.workspace.pendingInviteCount}
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Pending invites")}</span>
        </div>
        <div className="cc-tile" data-workspace-overview-key="cases">
          <span className="cc-tile-value">{d.caseCount}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Cases")}</span>
        </div>
        <div className="cc-tile" data-workspace-overview-key="evidence">
          <span className="cc-tile-value">{d.evidenceCount}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Evidence records")}</span>
        </div>
      </div>
      <div className="cc-section-foot">{expansionCopy.text("Workspace owner:")}{expansionCopy.text(" ")}
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-workspace-owner-email>{expansionCopy.text(d.ownerEmail ?? d.ownerUserId.slice(0, 8))}</span>{expansionCopy.text(" ")}{expansionCopy.text("· Created ")}{expansionCopy.text(relTime(env.workspace.createdAt))}
        {expansionCopy.text(isTeam && canManage ? (
          <>
            {expansionCopy.text(" · ")}
            <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/billing">{expansionCopy.text("Manage billing")}</Link>
            {expansionCopy.text(" · ")}
            <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/integrations">{expansionCopy.text("Manage integrations")}</Link>
          </>
        ) : null)}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Access & roles tab
// ---------------------------------------------------------------------------

function AccessTab({
  env,
  canManage,
}: {
  env: WorkspaceAdminEnvelope;
  canManage: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const a = env.sections.access;
  if (a.status === "unavailable") {
    return (
      <section className="cc-section" data-tab-body="access">
        <header className="cc-section-header">
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Access & Roles")}</h2>
        </header>
        <SectionNote status="unavailable" kind="access" />
      </section>
    );
  }
  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-section" data-tab-body="access">
      <header className="cc-section-header">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Access & Roles · ")}{a.members.length}</h2>
      </header>
      {a.members.length === 0 ? (
        <div className="cc-section-note">{expansionCopy.text("No active members.")}</div>
      ) : (
        <ul className="cases-list" data-workspace-members-list>
          {a.members.map((m) => (
            <li
              key={m.userId}
              className="cases-row"
              data-workspace-member-id={m.userId}
              data-workspace-member-role={m.role}
              data-workspace-member-status={m.status}
            >
              <div className="cases-row-link">
                <div className="cases-row-main">
                  <span className="cases-row-title">
                    {m.displayName ?? m.email ?? m.userId.slice(0, 8)}
                  </span>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    className="cases-row-scope"
                    data-workspace-member-role-chip={m.role}
                  >
                    {expansionCopy.text(identifierLabel(m.role))}
                  </span>
                </div>
                <div className="cases-row-meta">
                  {m.email ? <span>{m.email}</span> : null}
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-workspace-member-status-chip={m.status}>
                    {expansionCopy.text(identifierLabel(m.status))}
                  </span>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} title={m.joinedAt}>{expansionCopy.text("Joined ")}{expansionCopy.text(relTime(m.joinedAt))}
                  </span>
                  {expansionCopy.text(m.lastSeenAtUtc ? (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} title={m.lastSeenAtUtc}>{expansionCopy.text("Last seen ")}{expansionCopy.text(relTime(m.lastSeenAtUtc))}
                    </span>
                  ) : null)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {a.invites.length > 0 ? (
        <>
          <header className="cc-section-header" style={{ marginTop: 12 }}>
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Pending invites · ")}{a.invites.length}
            </h3>
          </header>
          <ul className="cases-list" data-workspace-invites-list>
            {a.invites.map((i) => (
              <li
                key={i.id}
                className="cases-row"
                data-workspace-invite-id={i.id}
                data-workspace-invite-role={i.role}
              >
                <div className="cases-row-link">
                  <div className="cases-row-main">
                    <span className="cases-row-title">{i.email}</span>
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cases-row-scope">{expansionCopy.text(identifierLabel(i.role))}</span>
                  </div>
                  <div className="cases-row-meta">
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} title={i.createdAt}>{expansionCopy.text("Invited ")}{expansionCopy.text(relTime(i.createdAt))}
                    </span>
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} title={i.expiresAt}>{expansionCopy.text("Expires ")}{expansionCopy.text(relTime(i.expiresAt))}
                    </span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {expansionCopy.text(a.status === "degraded" ? (
        <SectionNote status="degraded" kind="access" />
      ) : null)}

      {expansionCopy.text(canManage ? (
        <div className="cc-section-foot">{expansionCopy.text("Member invite + role-change actions are performed on the legacy /teams/[id] surface (audited). This panel is read-only.")}</div>
      ) : null)}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Role permission matrix tab
// ---------------------------------------------------------------------------

/**
 * PRO-T1C-03 (WS-ENT) — the Role Matrix is the SERVER's computed matrix
 * (GET /v1/platform/rbac/matrix, buildRbacMatrix over roleHasPermission), the
 * one /teams/[id] already renders. The hard-coded table it replaces said ADMIN
 * manages billing and runs destruction review and that VIEWER cannot download
 * reports or packages — all three contradicted the enforced permissions.
 */
function RoleMatrixTab({ currentRole }: { currentRole: string | null }) {
  const role =
    currentRole === "OWNER" || currentRole === "ADMIN" || currentRole === "MEMBER" || currentRole === "VIEWER"
      ? currentRole
      : null;
  return (
    <section className="cc-section" data-tab-body="permissions">
      <TeamPermissionMatrix currentRole={role} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Governance snapshot tab
// ---------------------------------------------------------------------------

function GovernanceSnapshotTab({ env }: { env: WorkspaceAdminEnvelope }) {
  const expansionCopy = useExpansionCopy();
  const g = env.sections.governanceSnapshot;
  if (g.status !== "ok" || !g.data) {
    return (
      <section className="cc-section" data-tab-body="governance">
        <header className="cc-section-header">
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Governance Snapshot")}</h2>
        </header>
        <SectionNote status={g.status} kind="governance" />
      </section>
    );
  }
  const d = g.data;
  const tiles = [
    { key: "legal_holds", label: "Active legal holds", value: d.activeLegalHoldsCount },
    { key: "case_legal_holds", label: "Case-level holds", value: d.activeCaseLegalHoldsCount },
    { key: "retention_policies", label: "Active retention policies", value: d.retentionPoliciesCount },
    { key: "pending_destruction", label: "Pending destruction reviews", value: d.pendingDestructionCount },
  ];
  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-section" data-tab-body="governance">
      <header className="cc-section-header">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Governance Snapshot")}</h2>
      </header>
      <div className="cc-tile-grid" data-workspace-governance-tiles>
        {expansionCopy.text(tiles.map((t) => (
          <div className="cc-tile" key={t.key} data-workspace-governance-tile={t.key}>
            <span className="cc-tile-value">{t.value}</span>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text(t.label)}</span>
          </div>
        )))}
      </div>
      <div className="cc-section-foot">{expansionCopy.text("Policy source:")}{expansionCopy.text(" ")}
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-workspace-policy-source={d.policySource}>
          {expansionCopy.text(d.policySource === "workspace_row"
            ? "workspace policy row"
            : "platform default")}
        </span>{expansionCopy.text(" ")}{expansionCopy.text("· Report downloads:")}{expansionCopy.text(" ")}
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-workspace-gate-report={d.allowReportDownload}>
          {expansionCopy.text(d.allowReportDownload ? "allowed" : "blocked")}
        </span>{expansionCopy.text(" ")}{expansionCopy.text("· Package downloads:")}{expansionCopy.text(" ")}
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-workspace-gate-package={d.allowPackageDownload}>
          {expansionCopy.text(d.allowPackageDownload ? "allowed" : "blocked")}
        </span>{expansionCopy.text(" ")}{expansionCopy.text("· Public verify:")}{expansionCopy.text(" ")}
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-workspace-gate-publicverify={d.allowPublicVerify}>
          {expansionCopy.text(d.allowPublicVerify ? "allowed" : "blocked")}
        </span>
        {expansionCopy.text(" · ")}
        <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/governance">{expansionCopy.text("Open governance control plane")}</Link>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Integrations posture tab
// ---------------------------------------------------------------------------

function IntegrationsPostureTab({
  env,
  canManage,
}: {
  env: WorkspaceAdminEnvelope;
  canManage: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const i = env.sections.integrationsPosture;
  if (i.status !== "ok" || !i.data) {
    return (
      <section className="cc-section" data-tab-body="integrations">
        <header className="cc-section-header">
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Integrations Posture")}</h2>
        </header>
        <SectionNote status={i.status} kind="integrations" />
      </section>
    );
  }
  const d = i.data;
  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-section" data-tab-body="integrations">
      <header className="cc-section-header">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Integrations Posture")}</h2>
      </header>
      <div className="cc-tile-grid" data-workspace-integrations-tiles>
        <div className="cc-tile" data-workspace-integrations-tile="api_credentials">
          <span className="cc-tile-value">{d.apiCredentialsCount}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("API credentials")}</span>
        </div>
        <div className="cc-tile" data-workspace-integrations-tile="webhooks">
          <span className="cc-tile-value">{d.webhookEndpointsCount}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Webhook endpoints")}</span>
        </div>
        <div
          className="cc-tile"
          data-workspace-integrations-tile="failed_deliveries"
          data-cc-tile-severe={d.recentFailedDeliveriesCount > 0 ? "true" : "false"}
        >
          <span className="cc-tile-value">{d.recentFailedDeliveriesCount}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Failed deliveries · 24h")}</span>
        </div>
      </div>
      <div className="cc-section-foot">{expansionCopy.text("Secrets are never surfaced here. ")}{expansionCopy.text(canManage ? (
          <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/integrations">{expansionCopy.text("Manage in Integrations")}</Link>
        ) : (
          "Administrators can manage details in Integrations."
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Billing tab
// ---------------------------------------------------------------------------

function BillingTab({
  env,
  canManage,
}: {
  env: WorkspaceAdminEnvelope;
  canManage: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  const b = env.sections.billing;
  if (b.status !== "ok" || !b.data) {
    return (
      <section className="cc-section" data-tab-body="billing">
        <header className="cc-section-header">
          <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Billing & Seats")}</h2>
        </header>
        <SectionNote status={b.status} kind="billing" />
      </section>
    );
  }
  const d = b.data;
  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-section" data-tab-body="billing">
      <header className="cc-section-header">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Billing & Seats")}</h2>
      </header>
      <div className="cc-tile-grid" data-workspace-billing-tiles>
        <div className="cc-tile" data-workspace-billing-tile="plan">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-value">{expansionCopy.text(planLabel(d.plan))}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Plan")}</span>
        </div>
        <div className="cc-tile" data-workspace-billing-tile="status">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-value">{expansionCopy.text(identifierLabel(d.status))}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Billing status")}</span>
        </div>
        <div className="cc-tile" data-workspace-billing-tile="seats">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-value">
            {d.activeMembers}{expansionCopy.text(" / ")}{expansionCopy.text(d.includedSeats || "—")}
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Seats used")}</span>
        </div>
        <div
          className="cc-tile"
          data-workspace-billing-tile="over_seat"
          data-cc-tile-severe={d.overSeatLimit ? "true" : "false"}
        >
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-value">{expansionCopy.text(d.overSeatLimit ? "Yes" : "No")}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Over seat limit")}</span>
        </div>
      </div>
      <div className="cc-section-foot">
        {expansionCopy.text(canManage ? (
          <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/billing">{expansionCopy.text("Open billing")}</Link>
        ) : (
          "Administrators can adjust plan + seats in Billing."
        ))}{expansionCopy.text(" ")}{expansionCopy.text("· This panel is read-only and does not change billing.")}</div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Operational accountability tab
// ---------------------------------------------------------------------------

function AccountabilityTab({ env }: { env: WorkspaceAdminEnvelope }) {
  const expansionCopy = useExpansionCopy();
  const a = env.sections.operationalAccountability;
  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-section" data-tab-body="accountability">
      <header className="cc-section-header">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Operational Accountability")}</h2>
      </header>
      {expansionCopy.text(a.reviewerWorkload ? (
        <div className="cc-tile-grid" data-workspace-reviewer-workload-tiles>
          <div className="cc-tile" data-workspace-reviewer-tile="queued">
            <span className="cc-tile-value">{a.reviewerWorkload.queuedCount}</span>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Queued")}</span>
          </div>
          <div className="cc-tile" data-workspace-reviewer-tile="assigned">
            <span className="cc-tile-value">{a.reviewerWorkload.assignedCount}</span>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Assigned")}</span>
          </div>
          <div
            className="cc-tile"
            data-workspace-reviewer-tile="overdue"
            data-cc-tile-severe={a.reviewerWorkload.overdueCount > 0 ? "true" : "false"}
          >
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-value">
              {/* Review L-4 — a lower bound reads "N+", never a fake exact figure. */}
              {expansionCopy.text(a.reviewerWorkload.slaCountsCapped
                ? `${a.reviewerWorkload.overdueCount}+`
                : a.reviewerWorkload.overdueCount)}
            </span>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Overdue")}</span>
          </div>
          <div
            className="cc-tile"
            data-workspace-reviewer-tile="escalations"
            data-cc-tile-severe={a.reviewerWorkload.openEscalationsCount > 0 ? "true" : "false"}
          >
            <span className="cc-tile-value">
              {a.reviewerWorkload.openEscalationsCount}
            </span>
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-tile-label">{expansionCopy.text("Open escalations")}</span>
          </div>
        </div>
      ) : null)}
      {expansionCopy.text(a.activities.length === 0 ? (
        <div className="cc-section-note">{expansionCopy.text("No recent team activity recorded yet.")}</div>
      ) : (
        <ul className="cases-activity-list" data-workspace-activity-list>
          {expansionCopy.text(a.activities.map((row) => (
            <li
              key={row.id}
              className="cases-activity-row"
              data-workspace-activity-event={row.eventType}
            >
              <div className="cases-activity-main">
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cases-activity-event">{expansionCopy.text(humanize(row.eventType))}</span>
                {expansionCopy.text(row.actorUserId ? (
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cases-activity-actor">{expansionCopy.text("by ")}{expansionCopy.text(row.actorUserId.slice(0, 8))}
                  </span>
                ) : null)}
                {expansionCopy.text(row.targetType ? (
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cases-activity-actor">{expansionCopy.text("· ")}{expansionCopy.text(identifierLabel(row.targetType))}
                  </span>
                ) : null)}
              </div>
              <time className="cases-activity-time" dateTime={row.createdAt}>
                {expansionCopy.text(relTime(row.createdAt))}
              </time>
            </li>
          )))}
        </ul>
      ))}
      {expansionCopy.text(a.status === "degraded" ? (
        <SectionNote status="degraded" kind="accountability" />
      ) : null)}
      <div className="cc-section-foot">{expansionCopy.text("Reviewer workload links to")}{expansionCopy.text(" ")}
        <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/reviewer-ops">{expansionCopy.text("Reviewer Ops")}</Link>{expansionCopy.text(". Browsing this activity feed is not itself recorded.")}</div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Shared shells + helpers
// ---------------------------------------------------------------------------

function SectionNote({
  status,
  kind,
}: {
  status: "degraded" | "unavailable" | "not_applicable" | "ok";
  kind: string;
}) {
 const expansionCopy = useExpansionCopy();
  if (status === "ok") return null;
  const copy =
    status === "degraded"
      ? "This section returned partial data. Some metrics may be missing."
      : status === "unavailable"
        ? "This section is temporarily unavailable. Retry shortly."
        : "Not applicable for this workspace.";
  return (
    <div
      className="cc-section-note"
      data-cc-section-status={status}
      data-cc-section-kind={kind}
    >
      {expansionCopy.text(copy)}
    </div>
  );
}

function ShellLoading() {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-page" data-workspace-admin-loading>
      <header className="cc-page-header">
        <div>
          <div className="cc-kicker">{expansionCopy.text("Workspace Administration")}</div>
          <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-title">{expansionCopy.text("Loading workspace…")}</h1>
        </div>
      </header>
      <section className="cc-section">
        <div className="cc-skeleton" />
      </section>
    </div>
  );
}

// CR1.6 — `ShellNoWorkspace` removed. PageRouteGate (admin.teams)
// already short-circuits non-actionable workspace states with the
// canonical CapabilityDegradedPanel / NeedsOrganization flow before
// this component renders. The legacy "No workspace selected" plain-
// text render was never reached.

function ShellAuthError({
  code,
}: {
  code: "auth_required" | "permission_denied";
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-page" data-workspace-admin-auth-error={code}>
      <header className="cc-page-header">
        <div>
          <div className="cc-kicker">{expansionCopy.text("Workspace Administration")}</div>
          <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-title">
            {expansionCopy.text(code === "auth_required" ? "Sign in required" : "Permission required")}
          </h1>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-subtitle">
            {expansionCopy.text(code === "auth_required"
              ? "Sign in to administer this workspace."
              : "You do not have permission to administer this workspace.")}
          </p>
        </div>
      </header>
    </div>
  );
}

function ShellNotFound() {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-page" data-workspace-admin-not-found>
      <header className="cc-page-header">
        <div>
          <div className="cc-kicker">{expansionCopy.text("Workspace Administration")}</div>
          <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-title">{expansionCopy.text("Workspace not found")}</h1>
        </div>
      </header>
    </div>
  );
}

function ShellUnavailable({ message }: { message: string }) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-page" data-workspace-admin-unavailable>
      <header className="cc-page-header">
        <div>
          <div className="cc-kicker">{expansionCopy.text("Workspace Administration")}</div>
          <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-title">{expansionCopy.text("Temporarily unavailable")}</h1>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-subtitle">{expansionCopy.text(message)}</p>
        </div>
      </header>
    </div>
  );
}

function humanize(s: string): string {
  return s
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function relTime(iso: string): string {
  const t = new Date(iso).getTime();
  const diff = Date.now() - t;
  if (Math.abs(diff) < 60_000) return "just now";
  const minutes = Math.floor(Math.abs(diff) / 60_000);
  if (minutes < 60) return `${minutes}m${diff < 0 ? " from now" : " ago"}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h${diff < 0 ? " from now" : " ago"}`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d${diff < 0 ? " from now" : " ago"}`;
  return new Date(iso).toISOString().slice(0, 10);
}
