"use client";
import {useAdvancedCopy as useExpansionCopy} from "../../../lib/advanced-copy/use-advanced-copy";

/**
 * Phase 4A — Governance Platform Dashboard.
 *
 * Distinct from the legacy `/governance` hub: this is the
 * enterprise org-level governance surface (orgs / departments /
 * delegated admin / policies / access reviews / cross-org).
 */

import { identifierLabel } from "@proovra/shared";
import { useCallback, useEffect, useState } from "react";

import type { GovernanceDashboardProjection } from "@proovra/shared";

import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
import { PageShell, PageHeader, PageSection } from "../../../components/ui/PageShell";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { apiFetch } from "../../../lib/api";

export default function GovernancePlatformPage() {
  return (
    <PageRouteGate routeId="workspace.governance_platform">
      <Shell />
    </PageRouteGate>
  );
}

function Shell() {
  const expansionCopy = useExpansionCopy();
  const [dashboard, setDashboard] = useState<GovernanceDashboardProjection | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const res = await apiFetch("/v1/governance/dashboard", { method: "GET" });
      setDashboard((res?.dashboard ?? null) as GovernanceDashboardProjection | null);
    } catch {
      setDashboard(null);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <PageShell
      data-governance-platform
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Governance")}
          title={expansionCopy.text("Governance Platform")}
          subtitle={expansionCopy.text("Compliance · access reviews · delegated administration · cross-org · policy violations · audit health · security health · trust health.")}
          primaryAction={
            <Button
              variant="enterprise"
              data-governance-platform-refresh
              disabled={busy}
              loading={busy}
              onClick={() => void refresh()}
            >
              {busy ? expansionCopy.text("Loading…") : expansionCopy.text("Refresh")}
            </Button>
          }
        />
      }
    >
      <nav
        data-governance-platform-nav
        style={{ display: "flex", gap: 10, flexWrap: "wrap" }}
      >
        <a data-governance-platform-link="departments" href="/governance-platform/departments" style={navLink}>{expansionCopy.text("Departments")}</a>
        <a data-governance-platform-link="delegated-admin" href="/security-center/identity" style={navLink} title={expansionCopy.text("Delegated administration is managed per member in Security Center")}>{expansionCopy.text("Delegated administration")}</a>
        <a data-governance-platform-link="policies" href="/governance-platform/policies" style={navLink}>{expansionCopy.text("Policies")}</a>
        <a data-governance-platform-link="access-reviews" href="/governance-platform/access-reviews" style={navLink}>{expansionCopy.text("Access Reviews")}</a>
        <a data-governance-platform-link="cross-org" href="/governance-platform/cross-org" style={navLink}>{expansionCopy.text("Cross-Org")}</a>
      </nav>

      {!dashboard ? (
        <EmptyState
          framed
          title={expansionCopy.text("Loading governance metrics…")}
          purpose="Compliance, access-review, delegated-admin and cross-org posture appears here once the governance dashboard loads."
        />
      ) : (
        <>
          <Family title={expansionCopy.text("Policy compliance")} anchor="data-governance-compliance">
            <Tile label={expansionCopy.text("Policies")} value={dashboard.compliance.policyCount} />
            <Tile label={expansionCopy.text("Active")} value={dashboard.compliance.policiesActive} />
            <Tile label={expansionCopy.text("Draft")} value={dashboard.compliance.policiesDraft} />
            <Tile label={expansionCopy.text("Deprecated")} value={dashboard.compliance.policiesDeprecated} />
          </Family>
          <Family title={expansionCopy.text("Access reviews")} anchor="data-governance-access-reviews">
            <Tile label={expansionCopy.text("Total campaigns")} value={dashboard.accessReviews.totalCampaigns} />
            <Tile label={expansionCopy.text("Open")} value={dashboard.accessReviews.openCampaigns} />
            <Tile label={expansionCopy.text("Pending items")} value={dashboard.accessReviews.pendingItems} />
            <Tile label={expansionCopy.text("Approved")} value={dashboard.accessReviews.approvedItems} />
            <Tile label={expansionCopy.text("Revoked")} value={dashboard.accessReviews.revokedItems} />
            <Tile label={expansionCopy.text("Escalated")} value={dashboard.accessReviews.escalatedItems} />
          </Family>
          <Family title={expansionCopy.text("Delegated admin")} anchor="data-governance-delegated">
            <Tile label={expansionCopy.text("Active scopes")} value={dashboard.delegatedAdminActivity.activeGrants} />
            <Tile label={expansionCopy.text("Revoked · 30d")} value={dashboard.delegatedAdminActivity.revokedLast30d} />
          </Family>
          <Family title={expansionCopy.text("Departments")} anchor="data-governance-departments-tiles">
            <Tile label={expansionCopy.text("Total")} value={dashboard.departments.total} />
          </Family>
          <Family title={expansionCopy.text("Cross-org")} anchor="data-governance-cross-org">
            <Tile label={expansionCopy.text("Active")} value={dashboard.crossOrg.activeGrants} />
            <Tile label={expansionCopy.text("Pending invitations")} value={dashboard.crossOrg.pendingInvitations} />
          </Family>
          <Family title={expansionCopy.text("Policy violations")} anchor="data-governance-violations">
            <Tile label={expansionCopy.text("Total · 30d")} value={dashboard.policyViolations.totalLast30d} />
            <Tile label={expansionCopy.text("Blocking · 30d")} value={dashboard.policyViolations.blockingLast30d} />
          </Family>
          <Family title={expansionCopy.text("Audit health")} anchor="data-governance-audit-health">
            <Tile label={expansionCopy.text("Events · 24h")} value={dashboard.auditHealth.activityEventsLast24h} />
            <Tile label={expansionCopy.text("Events · 30d")} value={dashboard.auditHealth.activityEventsLast30d} />
          </Family>
          <Family title={expansionCopy.text("Security health")} anchor="data-governance-security-health">
            <Tile label={expansionCopy.text("MFA coverage %")} value={`${dashboard.securityHealth.mfaCoveragePct}%`} />
            <Tile label={expansionCopy.text("SAML")} value={String(dashboard.securityHealth.samlEnabled)} />
            <Tile label={expansionCopy.text("SCIM")} value={String(dashboard.securityHealth.scimEnabled)} />
          </Family>
          <Family title={expansionCopy.text("Trust health")} anchor="data-governance-trust-health">
            <Tile label={expansionCopy.text("Trust articles")} value={dashboard.trustHealth.publishedTrustArticles} />
            <Tile label={expansionCopy.text("Methodology")} value={dashboard.trustHealth.publishedMethodologyArticles} />
            <Tile label={expansionCopy.text("AI Disclosure")} value={dashboard.trustHealth.publishedAiDisclosureArticles} />
            <Tile label={expansionCopy.text("Security")} value={dashboard.trustHealth.publishedSecurityArticles} />
            <Tile label={expansionCopy.text("Subprocessors")} value={dashboard.trustHealth.activeSubprocessors} />
          </Family>
          <Card
            variant="admin"
            padding="compact"
            data-governance-platform-limitations
          >
            <strong style={{ color: "var(--ink-primary, #0f172a)", fontSize: 12 }}>{expansionCopy.text("Standing limitations")}</strong>
            <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 11, color: "var(--ink-secondary, #475569)" }}>
              {dashboard.limitations.map((l) => (
                <li key={l}>{expansionCopy.text(identifierLabel(l))}</li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </PageShell>
  );
}

function Family({
  title,
  anchor,
  children,
}: {
  title: string;
  anchor: string;
  children: React.ReactNode;
}) {
  return (
    <PageSection title={title} {...({ [anchor]: "" } as Record<string, string>)}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 10,
        }}
      >
        {children}
      </div>
    </PageSection>
  );
}

function Tile({ label, value }: { label: string; value: string | number }) {
  return (
    <Card variant="summary" padding="compact" data-governance-tile={label}>
      <small style={{ fontSize: 11, color: "var(--ink-secondary, #475569)", fontWeight: 600 }}>{label}</small>
      <strong style={{ fontSize: 22, display: "block", marginTop: 4 }}>{value}</strong>
    </Card>
  );
}

const navLink = {
  fontSize: 12,
  color: "var(--ink-primary, #0f172a)",
  textDecoration: "underline",
  fontWeight: 600,
} as const;
