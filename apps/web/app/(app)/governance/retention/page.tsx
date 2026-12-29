"use client";
import { filterOptionLabel } from "../../../../lib/filter-option-copy";
import {useAdvancedCopy as useExpansionCopy} from "../../../../lib/advanced-copy/use-advanced-copy";

/**
 * Phase 27 — Retention Policies console.
 *
 * Operator surface for creating, updating, and transitioning versioned
 * retention policies (Phase 27 `EvidenceRetentionPolicy`). Replaces the
 * legacy default-retention-days field from Phase 14 with first-class
 * scoped policies (workspace / evidence-type / case / regulatory).
 *
 * Hard rules:
 *   - Free-form change notes are required on every mutation (audit
 *     trail), but the page NEVER displays privileged legal text from
 *     legal-hold rows. Notes shown here are operator-readable only.
 *   - SUPERSEDED / ARCHIVED policies cannot be re-edited (the API
 *     refuses with RETENTION_POLICY_TERMINAL).
 *   - Conflict warnings come from the dashboard route, not derived
 *     client-side.
 *
 * Tone: enterprise / SOC. No emoji, no playful copy. The header carries
 * a compliance-grade tagline; mutating buttons read PAUSE / SUPERSEDE /
 * ARCHIVE — explicit verbs.
 */

import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { apiFetch } from "../../../../lib/api";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import { formatUserDateTime } from "../../../../lib/date";
import { useTeamId, useTenantGuard } from "../../../../lib/platform-context";
import { Card } from "../../../../components/ui/Card";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { OperationalBreadcrumb } from "../../../../components/navigation/OperationalBreadcrumb";
import { RetentionInheritanceSummary } from "../../../../components/governance/RetentionInheritanceSummary";
import { RetentionConflictAlert } from "../../../../components/governance/RetentionConflictAlert";
import { StatusBadge } from "../../../../components/ui/StatusBadge";
import { VERIFICATION_DISCLOSURE_MODE_LABELS, parseVerificationDisclosureMode } from "@proovra/shared";
import { PageShell, PageHeader, PageSection } from "../../../../components/ui/PageShell";
import { Button } from "../../../../components/ui/Button";
import { Badge } from "../../../../components/ui/Badge";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { FilterBar } from "../../../../components/ui/FilterBar";
import { DataTable, type DataTableColumn } from "../../../../components/ui/DataTable";
import {
  retentionConflictLabel,
  retentionDecisionReasonLabel,
} from "../../../../lib/labels/governanceReviewLabels";
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../components/identity-security/StepUpModal";
import { EditRetentionPolicyDialog, editFailureMessage } from "./_EditRetentionPolicyDialog";

type PolicyStatus = "ACTIVE" | "PAUSED" | "SUPERSEDED" | "ARCHIVED";
type PolicyScope = "WORKSPACE" | "EVIDENCE_TYPE" | "CASE" | "REGULATORY";

type Policy = {
  id: string;
  teamId: string;
  displayName: string;
  description: string | null;
  status: PolicyStatus;
  scope: PolicyScope;
  scopeQualifier: string | null;
  caseId: string | null;
  retentionDays: number | null;
  immutable: boolean;
  autoExtensionEnabled: boolean;
  autoExtensionDays: number | null;
  supersededByPolicyId: string | null;
  currentVersion: number;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  archivedAtUtc: string | null;
};

type Version = {
  version: number;
  retentionDays: number | null;
  immutable: boolean;
  diffJson: unknown;
  authoredByUserId: string;
  changeNote: string | null;
  authoredAtUtc: string;
};

const SCOPE_LABEL: Record<PolicyScope, string> = {
  WORKSPACE: "Workspace",
  EVIDENCE_TYPE: "Evidence type",
  CASE: "Case",
  REGULATORY: "Regulatory",
};

// -----------------------------------------------------------------------------
// PHASE 12B CLUSTER 10 — server projections wired below.
//
// Both are READ-ONLY. This page renders exactly what the governance engine
// decided; it NEVER recomputes which policy wins, whether a record is held,
// or when a record becomes destroyable. `reason` / `source` / `conflicts`
// are the engine's own bounded vocabulary.
// -----------------------------------------------------------------------------

/** `GET /v1/governance/retention-policies/effective` */
type EffectiveRetentionDecision = {
  policy: Policy | null;
  reason: string;
  source: "team_policy" | "org_policy_inherited" | "none";
  inheritedTemplate?: {
    organizationId: string;
    retentionDays: number | null;
    immutable: boolean;
    description: string | null;
  };
  /**
   * The retention that GOVERNS — the engine's answer after the organization's
   * mandatory floor (null = indefinite). The inheritance panel shows the same
   * number from the same decision.
   */
  effectiveRetentionDays?: number | null;
  mandatoryFloorApplied?: boolean;
  conflicts: ReadonlyArray<{ code: string; detail: string }>;
};

/** The governing value, from the engine; older payloads fall back to the row. */
function governingRetentionDays(d: EffectiveRetentionDecision): number | null {
  if (d.effectiveRetentionDays !== undefined) return d.effectiveRetentionDays;
  if (d.policy) return d.policy.retentionDays;
  return d.inheritedTemplate ? d.inheritedTemplate.retentionDays : null;
}

/** `GET /v1/governance/retention-candidates` */
type RetentionCandidate = {
  id: string;
  retentionUntilUtc: string;
  retentionPolicySource: string | null;
  flaggedAtUtc: string | null;
  caseId: string | null;
  /** What the record's permanent verification page discloses. */
  verificationDisclosureMode: string | null;
};

const RETENTION_SOURCE_LABEL: Record<
  EffectiveRetentionDecision["source"],
  string
> = {
  team_policy: "Workspace policy",
  org_policy_inherited: "Inherited organization template",
  none: "No policy — indefinite retention",
};

/** Deterministic page sizes. The API caps at 200. */
const CANDIDATE_PAGE_SIZES = [25, 50, 100, 200] as const;

/**
 * Bounded resolution of an unknown fetch failure into the three states this
 * page renders differently: denial (authorization), error (everything else).
 * Never surfaces a raw backend message — `toSafeUserError` is the only
 * sanctioned display path.
 */
function classifyReadFailure(err: unknown): {
  kind: "denied" | "error";
  message: string;
} {
  const e = err as { statusCode?: number; message?: string };
  if (e?.statusCode === 403 || e?.statusCode === 404) {
    return {
      kind: "denied",
      message:
        "You do not have the governance permission required to read this in the current workspace.",
    };
  }
  return {
    kind: "error",
    message: toSafeUserError(err, {
      message: "Unable to load this governance projection.",
    }).message,
  };
}

// Phase 38.9 — wrap in canonical PageRouteGate. `governance.retention`
// is organization-only.
export default function RetentionPoliciesPage() {
  return (
    <PageRouteGate routeId="governance.retention">
      <RetentionPoliciesPageInner />
    </PageRouteGate>
  );
}

function RetentionPoliciesPageInner() {
  const expansionCopy = useExpansionCopy();
  const { askReason } = useConfirmAction();
  const teamId = useTeamId();
  const [policies, setPolicies] = useState<Policy[] | null>(null);
  // Template policies held in Evidence Lifecycle → Retention bind records too.
  const [lifecycleTemplateCount, setLifecycleTemplateCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<PolicyStatus | "ALL">("ALL");
  const [selectedVersionsFor, setSelectedVersionsFor] = useState<string | null>(
    null,
  );
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  // BATCH J — PATCH /v1/governance/retention-policies/:id (edit a policy).
  // The route is step-up gated on RETENTION_POLICY_UPDATE; the canonical hook
  // owns the challenge and the single retry.
  const stepUp = useStepUpAction({ teamId: teamId ?? null });
  const [editingPolicy, setEditingPolicy] = useState<Policy | null>(null);
  const [policyNotice, setPolicyNotice] = useState<string | null>(null);

  // PHASE 12B CLUSTER 10 — tenant generation guard. Every async read below
  // captures the generation before awaiting and drops the response if the
  // operator switched workspace mid-flight, so one workspace's retention
  // projection can never paint into another's console.
  const { stamp, isStale } = useTenantGuard();

  // --- Effective retention resolution (server decision) --------------------
  const [effective, setEffective] = useState<EffectiveRetentionDecision | null>(
    null,
  );
  const [effectiveLoading, setEffectiveLoading] = useState(false);
  const [effectiveFailure, setEffectiveFailure] = useState<{
    kind: "denied" | "error";
    message: string;
  } | null>(null);
  const [evidenceTypeFilter, setEvidenceTypeFilter] = useState("");
  const [jurisdictionFilter, setJurisdictionFilter] = useState("");

  // --- Retention reconciliation candidates ---------------------------------
  const [candidates, setCandidates] = useState<RetentionCandidate[] | null>(
    null,
  );
  const [candidatesFailure, setCandidatesFailure] = useState<{
    kind: "denied" | "error";
    message: string;
  } | null>(null);
  const [candidateLimit, setCandidateLimit] = useState<number>(
    CANDIDATE_PAGE_SIZES[1],
  );

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    const status = statusFilter === "ALL" ? "" : `&status=${statusFilter}`;
    apiFetch(
      `/v1/governance/retention-policies?teamId=${encodeURIComponent(teamId)}${status}`,
      { method: "GET" },
    )
      .then((res: { policies: Policy[]; lifecycleTemplateCount?: number }) => {
        if (cancelled) return;
        setPolicies(res.policies);
        setLifecycleTemplateCount(res.lifecycleTemplateCount ?? 0);
        setError(null);
      })
      .catch((err: { message?: string }) => {
        if (cancelled) return;
        setError(toSafeUserError(err, { message: "Unable to load policies." }).message);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, statusFilter]);

  const loadEffective = useCallback(async () => {
    if (!teamId) return;
    const captured = stamp();
    setEffectiveLoading(true);
    setEffectiveFailure(null);
    const params = new URLSearchParams({ teamId });
    if (evidenceTypeFilter) params.set("evidenceType", evidenceTypeFilter);
    if (jurisdictionFilter.trim()) {
      params.set("jurisdiction", jurisdictionFilter.trim());
    }
    try {
      const res: EffectiveRetentionDecision = await apiFetch(
        `/v1/governance/retention-policies/effective?${params.toString()}`,
        { method: "GET" },
      );
      if (isStale(captured)) return;
      setEffective(res);
    } catch (err) {
      if (isStale(captured)) return;
      setEffective(null);
      setEffectiveFailure(classifyReadFailure(err));
    } finally {
      if (!isStale(captured)) setEffectiveLoading(false);
    }
  }, [teamId, evidenceTypeFilter, jurisdictionFilter, stamp, isStale]);

  useEffect(() => {
    void loadEffective();
  }, [loadEffective]);

  const loadCandidates = useCallback(async () => {
    if (!teamId) return;
    const captured = stamp();
    setCandidates(null);
    setCandidatesFailure(null);
    try {
      const res: { candidates: RetentionCandidate[] } = await apiFetch(
        `/v1/governance/retention-candidates?teamId=${encodeURIComponent(teamId)}&limit=${candidateLimit}`,
        { method: "GET" },
      );
      if (isStale(captured)) return;
      setCandidates(res.candidates);
    } catch (err) {
      if (isStale(captured)) return;
      setCandidates([]);
      setCandidatesFailure(classifyReadFailure(err));
    }
  }, [teamId, candidateLimit, stamp, isStale]);

  useEffect(() => {
    void loadCandidates();
  }, [loadCandidates]);

  async function refresh() {
    if (!teamId) return;
    const status = statusFilter === "ALL" ? "" : `&status=${statusFilter}`;
    const res: { policies: Policy[] } = await apiFetch(
      `/v1/governance/retention-policies?teamId=${encodeURIComponent(teamId)}${status}`,
      { method: "GET" },
    );
    setPolicies(res.policies);
  }

  async function loadVersions(policyId: string) {
    if (!teamId) return;
    setSelectedVersionsFor(policyId);
    setVersions(null);
    try {
      const res: { versions: Version[] } = await apiFetch(
        `/v1/governance/retention-policies/${policyId}/versions?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      );
      setVersions(res.versions);
    } catch (err) {
      const e = err as { message?: string };
      setError(toSafeUserError(e, { message: "Could not load policy versions." }).message);
      setSelectedVersionsFor(null);
    }
  }

  async function transition(
    policy: Policy,
    nextStatus: PolicyStatus,
  ): Promise<void> {
    if (!teamId) return;
    const note = await askReason({
      title: expansionCopy.text("Change note"),
      description: expansionCopy.text("Required. It is kept in the audit trail."),
      reasonLabel: "Why change this policy?",
      confirmLabel: expansionCopy.text("Continue"),
      testId: "retention-policy-transition-note",
    });
    if (!note) return;
    try {
      // AUD-0058 — a transition is stepped up on the server (as an edit is):
      // it runs through the same step-up hook, so the modal opens instead of
      // a refusal the page could not act on.
      await stepUp.runStepUpAction((headers) =>
        apiFetch(
          `/v1/governance/retention-policies/${policy.id}/transition`,
          {
            method: "POST",
            headers: { "content-type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify({
              teamId,
              nextStatus,
              changeNote: note.trim(),
            }),
          },
        ),
      );
      setError(null);
      await refresh();
    } catch (err) {
      // Said on the page, never in a browser alert.
      setError(editFailureMessage(err));
    }
  }

  const visiblePolicies = useMemo(() => policies ?? [], [policies]);

  const columns: DataTableColumn<Policy>[] = [
    {
      key: "policy",
      header: expansionCopy.text("Policy"),
      render: (p) => (
        <div>
          <div style={{ fontWeight: 600 }}>{p.displayName}</div>
          {p.description ? (
            <div style={mutedStyle}>{p.description}</div>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
            {p.immutable ? (
              <Badge tone="governance" subtle>{expansionCopy.text("Immutable")}</Badge>
            ) : null}
            {p.autoExtensionEnabled ? (
              <Badge tone="info" subtle>{expansionCopy.text("Auto-extend")}</Badge>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      key: "scope",
      header: expansionCopy.text("Scope"),
      render: (p) => (
        <div>
          {expansionCopy.text(SCOPE_LABEL[p.scope])}
          {p.scopeQualifier ? (
            <div style={mutedStyle}>{p.scopeQualifier}</div>
          ) : null}
        </div>
      ),
    },
    {
      key: "retention",
      header: expansionCopy.text("Retention"),
      nowrap: true,
      render: (p) =>
        p.retentionDays === null
          ? "Indefinite"
          : `${p.retentionDays.toLocaleString()} days`,
    },
    {
      key: "status",
      header: expansionCopy.text("Status"),
      render: (p) => <StatusBadge status={p.status} />,
    },
    {
      key: "version",
      header: expansionCopy.text("Version"),
      nowrap: true,
      render: (p) => `v${p.currentVersion}`,
    },
  ];

  // PHASE 12B CLUSTER 10 — candidate columns. Drill-down goes to the
  // canonical evidence record; the queue itself never mutates anything.
  const candidateColumns: DataTableColumn<RetentionCandidate>[] = [
    {
      key: "evidence",
      header: expansionCopy.text("Evidence"),
      render: (c) => (
        <Link
          href={`/evidence/${c.id}`}
          style={{ ...monoLinkStyle }}
          data-retention-candidate-row={c.id}
        >
          {c.id.slice(0, 8)}{expansionCopy.text("…")}</Link>
      ),
    },
    {
      key: "retentionUntil",
      header: expansionCopy.text("Retention until"),
      nowrap: true,
      render: (c) => formatUserDateTime(c.retentionUntilUtc),
    },
    {
      key: "flagged",
      header: expansionCopy.text("Flagged"),
      nowrap: true,
      render: (c) =>
        c.flaggedAtUtc ? (
          formatUserDateTime(c.flaggedAtUtc)
        ) : (
          <span style={mutedStyle}>{expansionCopy.text("—")}</span>
        ),
    },
    {
      key: "source",
      header: expansionCopy.text("Policy source"),
      render: (c) =>
        c.retentionPolicySource ? (
          <code style={{ fontSize: 12 }}>{c.retentionPolicySource}</code>
        ) : (
          <span style={mutedStyle}>{expansionCopy.text("—")}</span>
        ),
    },
    {
      key: "verificationPage",
      header: expansionCopy.text("Verification page"),
      // The shared disclosure vocabulary; an unknown or absent value reads as
      // the fail-closed default, never as a raw code.
      render: (c) =>
        VERIFICATION_DISCLOSURE_MODE_LABELS[parseVerificationDisclosureMode(c.verificationDisclosureMode) ?? "VERIFICATION_ONLY"],
    },
    {
      key: "case",
      header: expansionCopy.text("Matter"),
      render: (c) =>
        c.caseId ? (
          <Link href={`/cases/${c.caseId}`} style={monoLinkStyle}>
            {c.caseId.slice(0, 8)}{expansionCopy.text("…")}</Link>
        ) : (
          <span style={mutedStyle}>{expansionCopy.text("—")}</span>
        ),
    },
  ];

  return (
    <PageShell
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Governance")}
          title={expansionCopy.text("Retention policies")}
          subtitle={expansionCopy.text("Versioned retention rules. The most specific rule wins: case, then evidence type, then regulatory, then workspace. Every change creates a new version; earlier versions are kept.")}
          contextStrip={
            <OperationalBreadcrumb
              routeId="governance.retention"
              items={[
                { label: "Retention policies" },
              ]}
            />
          }
          primaryAction={
            <Button
              variant="enterprise"
              onClick={() => setShowCreate(true)}
              disabled={!teamId}
            >{expansionCopy.text("New policy")}</Button>
          }
        />
      }
    >
      <nav style={navStyle}>
        <Link href="/governance/lifecycle" style={navLinkStyle}>{expansionCopy.text("← Governance operations")}</Link>
        <Link href="/governance/destruction" style={navLinkStyle}>{expansionCopy.text("Destruction queue →")}</Link>
      </nav>

      {/* Phase F — surface the Phase B0 inheritance resolver so
          operators see at a glance whether this workspace is
          governed by a local policy, an inherited org template, or
          no policy at all. */}
      <div>
        <RetentionInheritanceSummary teamId={teamId ?? null} />
      </div>

      {/* Phase G1 (F.4) — surface retention policy conflicts so
          governance admins see them at the top of the page instead
          of buried in the dashboard signal. */}
      <RetentionConflictAlert teamId={teamId ?? null} />

      {/* PHASE 12B CLUSTER 10 — effective retention resolution. The engine
          decides; this section only reports the decision, its source, and
          the bounded conflict codes it emitted. */}
      <PageSection
        title={expansionCopy.text("Effective retention")}
        action={
          <FilterBar>
            <FilterBar.Select
              label={expansionCopy.text("Evidence type")}
              showLabel
              value={evidenceTypeFilter}
              onChange={setEvidenceTypeFilter}
              options={[
                { value: "", label: filterOptionLabel("Any", expansionCopy.locale) },
                { value: "PHOTO", label: filterOptionLabel("Photo", expansionCopy.locale) },
                { value: "VIDEO", label: filterOptionLabel("Video", expansionCopy.locale) },
                { value: "AUDIO", label: filterOptionLabel("Audio", expansionCopy.locale) },
                { value: "DOCUMENT", label: filterOptionLabel("Document", expansionCopy.locale) },
              ]}
            />
            <FilterBar.Select
              label={expansionCopy.text("Jurisdiction")}
              showLabel
              value={jurisdictionFilter}
              onChange={setJurisdictionFilter}
              options={[
                { value: "", label: filterOptionLabel("Any", expansionCopy.locale) },
                { value: "EU", label: filterOptionLabel("Eu", expansionCopy.locale) },
                { value: "UK", label: filterOptionLabel("Uk", expansionCopy.locale) },
                { value: "US", label: filterOptionLabel("Us", expansionCopy.locale) },
              ]}
            />
          </FilterBar>
        }
      >
        {!teamId ? (
          <EmptyState
            framed
            title={expansionCopy.text("No workspace selected")}
            purpose="Switch to an organization workspace to resolve its effective retention rule."
          />
        ) : effectiveFailure ? (
          <Card
            variant="status"
            tone="risk"
            padding="compact"
            data-effective-retention-failure={effectiveFailure.kind}
          >
            {effectiveFailure.message}
          </Card>
        ) : effectiveLoading && !effective ? (
          <p style={mutedStyle} data-effective-retention-loading>{expansionCopy.text("Resolving effective retention…")}</p>
        ) : !effective ? (
          <EmptyState
            title={expansionCopy.text("No retention decision available")}
            purpose="The governance engine returned no decision for this scope."
          />
        ) : (
          <Card
            variant="admin"
            padding="compact"
            data-effective-retention-source={effective.source}
          >
            <div style={effectiveGridStyle}>
              <div>
                <div style={fieldLabelTextStyle}>{expansionCopy.text("Source")}</div>
                <div style={{ fontWeight: 600 }}>
                  {expansionCopy.text(RETENTION_SOURCE_LABEL[effective.source])}
                </div>
              </div>
              <div>
                <div style={fieldLabelTextStyle}>{expansionCopy.text("Retention")}</div>
                <div style={{ fontWeight: 600 }} data-effective-retention-days>
                  {(() => {
                    const days = governingRetentionDays(effective);
                    return days === null ? "Indefinite" : `${days.toLocaleString()} days`;
                  })()}
                </div>
                {effective.mandatoryFloorApplied ? (
                  <div style={{ ...mutedStyle, fontSize: 12 }} data-effective-retention-floor>{expansionCopy.text("Raised to the organization's required minimum")}</div>
                ) : null}
              </div>
              <div>
                <div style={fieldLabelTextStyle}>{expansionCopy.text("Governing policy")}</div>
                <div>
                  {effective.policy ? (
                    <>
                      <span style={{ fontWeight: 600 }}>
                        {effective.policy.displayName}
                      </span>{" "}
                      <span style={mutedStyle}>{expansionCopy.text("(")}{expansionCopy.text(SCOPE_LABEL[effective.policy.scope])}{expansionCopy.text(" · v")}{effective.policy.currentVersion}{expansionCopy.text(")")}</span>
                    </>
                  ) : (
                    <span style={mutedStyle}>{expansionCopy.text("None")}</span>
                  )}
                </div>
              </div>
              <div>
                <div style={fieldLabelTextStyle}>{expansionCopy.text("Immutable")}</div>
                <div>
                  {effective.policy?.immutable ||
                  effective.inheritedTemplate?.immutable ? (
                    <Badge tone="governance" subtle>{expansionCopy.text("Immutable")}</Badge>
                  ) : (
                    <span style={mutedStyle}>{expansionCopy.text("No")}</span>
                  )}
                </div>
              </div>
            </div>
            <p style={{ ...mutedStyle, marginTop: 10, marginBottom: 0 }}>
              {expansionCopy.text(retentionDecisionReasonLabel(effective.reason))}{" "}
              <code data-identifier>{effective.reason}</code>
            </p>
            {effective.conflicts.length > 0 ? (
              <ul style={{ ...listStyle, marginTop: 10 }}>
                {effective.conflicts.map((c) => (
                  <li
                    key={`${c.code}:${c.detail}`}
                    style={{ fontSize: 13, marginTop: 4 }}
                    data-effective-retention-conflict={c.code}
                  >
                    <Badge tone="risk" subtle>
                      {expansionCopy.text(retentionConflictLabel(c.code))}
                    </Badge>{" "}
                    {c.detail}
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        )}
      </PageSection>

      {/* PHASE 12B CLUSTER 10 — retention reconciliation candidates. The
          reconciliation worker flags these; the console is read-only and
          offers drill-down only. Approving destruction happens in the
          destruction queue, behind its own review + step-up gate. */}
      <PageSection
        title={expansionCopy.text("Reconciliation candidates")}
        action={
          <FilterBar>
            <FilterBar.Select
              label={expansionCopy.text("Page size")}
              showLabel
              value={String(candidateLimit)}
              onChange={(v) => setCandidateLimit(Number(v))}
              options={CANDIDATE_PAGE_SIZES.map((n) => ({
                value: String(n),
                label: `${n} rows`,
              }))}
            />
          </FilterBar>
        }
      >
        <p style={{ ...mutedStyle, marginTop: 0 }}>{expansionCopy.text("Sealed records flagged as past their effective horizon, newest flag first. Records under legal hold are excluded by the engine and never appear here. This view proposes nothing — it reports what the worker found.")}</p>
        {!teamId ? (
          <EmptyState
            framed
            title={expansionCopy.text("No workspace selected")}
            purpose="Switch to an organization workspace to view its reconciliation candidates."
          />
        ) : candidatesFailure ? (
          <Card
            variant="status"
            tone="risk"
            padding="compact"
            data-retention-candidates-failure={candidatesFailure.kind}
          >
            {candidatesFailure.message}
          </Card>
        ) : (
          <div data-retention-candidates-table>
            <DataTable
              ariaLabel={expansionCopy.text("Retention reconciliation candidates")}
              columns={expansionCopy.columns(candidateColumns)}
              rows={candidates ?? []}
              getRowId={(c) => c.id}
              loading={!candidates}
              emptyState={
                <EmptyState
                  title={expansionCopy.text("No records flagged")}
                  purpose="No sealed record has been flagged as past its retention period."
                />
              }
            />
          </div>
        )}
      </PageSection>

      <PageSection
        title={expansionCopy.text("Policies")}
        action={
          <FilterBar>
            <FilterBar.Select
              label={expansionCopy.text("Status")}
              showLabel
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as PolicyStatus | "ALL")}
              options={[
                { value: "ALL", label: filterOptionLabel("All", expansionCopy.locale) },
                { value: "ACTIVE", label: filterOptionLabel("Active", expansionCopy.locale) },
                { value: "PAUSED", label: filterOptionLabel("Paused", expansionCopy.locale) },
                { value: "SUPERSEDED", label: filterOptionLabel("Superseded", expansionCopy.locale) },
                { value: "ARCHIVED", label: filterOptionLabel("Archived", expansionCopy.locale) },
              ]}
            />
          </FilterBar>
        }
      >
        {error ? <div style={errorBoxStyle} role="alert">{expansionCopy.text(error)}</div> : null}
        {lifecycleTemplateCount > 0 ? (
          <p data-retention-other-table style={{ ...mutedStyle, margin: "8px 0" }}>
            {lifecycleTemplateCount}{expansionCopy.text(" more in force in")}{" "}
            <a href="/evidence-lifecycle/retention">{expansionCopy.text("Evidence Lifecycle → Retention")}</a>{expansionCopy.text(".")}</p>
        ) : null}
        {policyNotice ? (
          <p role="status" data-retention-policy-notice style={{ ...mutedStyle, margin: "8px 0" }}>
            {policyNotice}
          </p>
        ) : null}

        {!teamId ? (
          <EmptyState
            framed
            title={expansionCopy.text("No workspace selected")}
            purpose="Switch to an organization workspace to view and manage its retention policies."
          />
        ) : (
          <DataTable
            ariaLabel={expansionCopy.text("Retention policies")}
            columns={expansionCopy.columns(columns)}
            rows={visiblePolicies}
            getRowId={(p) => p.id}
            loading={!policies}
            rowActions={(p) => (
              <div style={actionRowStyle}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => loadVersions(p.id)}
                >{expansionCopy.text("Versions")}</Button>
                {p.status === "ACTIVE" || p.status === "PAUSED" ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={expansionCopy.text(`Edit retention policy ${p.displayName}`)}
                    aria-haspopup="dialog"
                    data-retention-policy-edit={p.id}
                    onClick={() => {
                      setPolicyNotice(null);
                      setEditingPolicy(p);
                    }}
                  >{expansionCopy.text("Edit")}</Button>
                ) : null}
                {p.status === "ACTIVE" ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => transition(p, "PAUSED")}
                  >{expansionCopy.text("Pause")}</Button>
                ) : null}
                {p.status === "PAUSED" ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => transition(p, "ACTIVE")}
                  >{expansionCopy.text("Resume")}</Button>
                ) : null}
                {p.status === "ACTIVE" || p.status === "PAUSED" ? (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => transition(p, "SUPERSEDED")}
                    >{expansionCopy.text("Supersede")}</Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => transition(p, "ARCHIVED")}
                    >{expansionCopy.text("Archive")}</Button>
                  </>
                ) : null}
                {p.status === "SUPERSEDED" ? (
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => transition(p, "ARCHIVED")}
                  >{expansionCopy.text("Archive")}</Button>
                ) : null}
              </div>
            )}
            emptyState={
              <EmptyState
                title={expansionCopy.text("No retention policy configured")}
                purpose="No policies match the current filter. Create a scoped retention policy to govern how long sealed evidence is preserved."
                action={
                  <Button
                    variant="enterprise"
                    onClick={() => setShowCreate(true)}
                    disabled={!teamId}
                  >{expansionCopy.text("New policy")}</Button>
                }
              />
            }
          />
        )}
      </PageSection>

      {selectedVersionsFor ? (
        <VersionsModal
          versions={versions}
          onClose={() => {
            setSelectedVersionsFor(null);
            setVersions(null);
          }}
        />
      ) : null}

      {editingPolicy && teamId ? (
        <EditRetentionPolicyDialog
          key={editingPolicy.id}
          teamId={teamId}
          policy={editingPolicy}
          runStepUpAction={stepUp.runStepUpAction}
          onCancel={() => setEditingPolicy(null)}
          onSaved={(message) => {
            const savedId = editingPolicy.id;
            setEditingPolicy(null);
            setPolicyNotice(message);
            void refresh().catch((err: unknown) => {
              setError(toSafeUserError(err, { message: "Unable to load policies." }).message);
            });
            if (selectedVersionsFor === savedId) void loadVersions(savedId);
          }}
        />
      ) : null}

      <StepUpModal control={stepUp} />

      {showCreate && teamId ? (
        <CreatePolicyModal
          teamId={teamId}
          runStepUpAction={stepUp.runStepUpAction}
          onCancel={() => setShowCreate(false)}
          onCreated={async () => {
            setShowCreate(false);
            await refresh();
          }}
        />
      ) : null}
    </PageShell>
  );
}

function VersionsModal({
  versions,
  onClose,
}: {
  versions: Version[] | null;
  onClose: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div style={modalBackdropStyle} role="dialog" aria-modal>
      <div style={{ ...modalStyle, maxWidth: 720 }}>
        <h3 style={sectionTitleStyle}>{expansionCopy.text("Policy versions")}</h3>
        <p style={{ ...mutedStyle, marginBottom: 12 }}>{expansionCopy.text("Append-only history. Each row is the snapshot of the policy at that version, with the structured diff against the previous version.")}</p>
        {!versions ? (
          <p style={mutedStyle}>{expansionCopy.text("Loading versions…")}</p>
        ) : versions.length === 0 ? (
          <p style={mutedStyle}>{expansionCopy.text("No versions to show.")}</p>
        ) : (
          <ul style={listStyle}>
            {versions.map((v) => (
              <li key={v.version} style={versionRowStyle}>
                <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                  <strong>{expansionCopy.text("v")}{v.version}</strong>
                  <span style={mutedStyle}>
                    {formatUserDateTime(v.authoredAtUtc)}
                  </span>
                </div>
                <div style={{ fontSize: 13, marginTop: 4 }}>{expansionCopy.text("Retention:")}{" "}
                  <strong>
                    {v.retentionDays === null
                      ? expansionCopy.text("Indefinite")
                      : expansionCopy.text(`${v.retentionDays} days`)}
                  </strong>
                  {v.immutable ? (
                    <span style={{ marginLeft: 8 }}>{expansionCopy.text("· Immutable")}</span>
                  ) : null}
                </div>
                {v.changeNote ? (
                  <div style={mutedStyle}>{v.changeNote}</div>
                ) : null}
                <details style={{ marginTop: 6 }}>
                  <summary style={{ fontSize: 12, color: "#475569" }}>{expansionCopy.text("Structured diff")}</summary>
                  <pre style={preStyle}>
                    {JSON.stringify(v.diffJson, null, 2)}
                  </pre>
                </details>
              </li>
            ))}
          </ul>
        )}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            marginTop: 16,
          }}
        >
          <button type="button" style={secondaryButtonStyle} onClick={onClose}>{expansionCopy.text("Close")}</button>
        </div>
      </div>
    </div>
  );
}

function CreatePolicyModal({
  teamId,
  runStepUpAction,
  onCancel,
  onCreated,
}: {
  teamId: string;
  /** AUD-0058 — creation is stepped up on the server, as an edit is. */
  runStepUpAction: <T>(action: (headers?: Record<string, string>) => Promise<T>) => Promise<T>;
  onCancel: () => void;
  onCreated: () => Promise<void>;
}) {
  const expansionCopy = useExpansionCopy();
  const [createError, setCreateError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [description, setDescription] = useState("");
  const [scope, setScope] = useState<PolicyScope>("WORKSPACE");
  const [scopeQualifier, setScopeQualifier] = useState("");
  const [caseId, setCaseId] = useState("");
  const [retentionDays, setRetentionDays] = useState<string>("");
  const [immutable, setImmutable] = useState(false);
  const [autoExtensionEnabled, setAutoExtensionEnabled] = useState(false);
  const [autoExtensionDays, setAutoExtensionDays] = useState<string>("");
  const [changeNote, setChangeNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!displayName.trim()) return;
    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        teamId,
        displayName: displayName.trim(),
        description: description.trim() ? description.trim() : null,
        scope,
        scopeQualifier:
          scope === "EVIDENCE_TYPE" || scope === "REGULATORY"
            ? scopeQualifier.trim() || null
            : null,
        caseId: scope === "CASE" ? caseId.trim() || null : null,
        retentionDays: retentionDays.trim() ? Number(retentionDays) : null,
        immutable,
        autoExtensionEnabled,
        autoExtensionDays:
          autoExtensionEnabled && autoExtensionDays.trim()
            ? Number(autoExtensionDays)
            : null,
        changeNote: changeNote.trim() || undefined,
      };
      setCreateError(null);
      await runStepUpAction((headers) =>
        apiFetch("/v1/governance/retention-policies", {
          method: "POST",
          headers: { "content-type": "application/json", ...(headers ?? {}) },
          body: JSON.stringify(body),
        }),
      );
      await onCreated();
    } catch (err) {
      // In the form, next to the fields the person is editing.
      setCreateError(
        (err as { code?: string } | null)?.code === "STEP_UP_CANCEL"
          ? "Identity verification was cancelled, so no policy was created."
          : toSafeUserError(err, { message: "Could not create policy." }).message,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={modalBackdropStyle} role="dialog" aria-modal>
      <div style={{ ...modalStyle, maxWidth: 560 }}>
        <h3 style={sectionTitleStyle}>{expansionCopy.text("New retention policy")}</h3>
        {createError ? (
          <div style={errorBoxStyle} role="alert" data-retention-create-error>
            {createError}
          </div>
        ) : null}

        <Field label={expansionCopy.text("Display name")}>
          <input
            style={inputStyle}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value.slice(0, 180))}
            placeholder={expansionCopy.text("e.g. EU GDPR Standard 30d")}
            autoFocus
          />
        </Field>

        <Field label={expansionCopy.text("Description (operator-readable only)")}>
          <textarea
            style={{ ...inputStyle, minHeight: 60 }}
            value={description}
            onChange={(e) => setDescription(e.target.value.slice(0, 2000))}
            placeholder={expansionCopy.text("Optional description. Never store privileged legal text.")}
          />
        </Field>

        <Field label={expansionCopy.text("Scope")}>
          <AppListbox
            value={scope}
            options={[
              { value: "WORKSPACE", label: filterOptionLabel("Workspace", expansionCopy.locale) },
              { value: "EVIDENCE_TYPE", label: filterOptionLabel("Evidence type", expansionCopy.locale) },
              { value: "CASE", label: filterOptionLabel("Case", expansionCopy.locale) },
              { value: "REGULATORY", label: filterOptionLabel("Regulatory", expansionCopy.locale) },
            ]}
            onChange={(next) => setScope(next as PolicyScope)}
          />
        </Field>

        {scope === "EVIDENCE_TYPE" ? (
          <Field label={expansionCopy.text("Evidence type qualifier")}>
            <input
              style={inputStyle}
              value={scopeQualifier}
              onChange={(e) =>
                setScopeQualifier(e.target.value.slice(0, 40))
              }
              placeholder={expansionCopy.text("PHOTO | VIDEO | AUDIO | DOCUMENT")}
            />
          </Field>
        ) : null}

        {scope === "REGULATORY" ? (
          <Field label={expansionCopy.text("Jurisdiction code")}>
            <input
              style={inputStyle}
              value={scopeQualifier}
              onChange={(e) =>
                setScopeQualifier(e.target.value.slice(0, 40))
              }
              placeholder={expansionCopy.text("e.g. EU, US-NY, UK")}
            />
          </Field>
        ) : null}

        {scope === "CASE" ? (
          <Field label={expansionCopy.text("Case ID")}>
            <input
              style={inputStyle}
              value={caseId}
              onChange={(e) => setCaseId(e.target.value.trim())}
              placeholder={expansionCopy.text("Paste the case ID")}
            />
          </Field>
        ) : null}

        <Field label={expansionCopy.text("Retention (days). Empty = indefinite.")}>
          <input
            type="number"
            min={0}
            max={36500}
            style={inputStyle}
            value={retentionDays}
            onChange={(e) => setRetentionDays(e.target.value)}
          />
        </Field>

        <Toggle
          label={expansionCopy.text("Immutable — block destruction even after expiry")}
          value={immutable}
          onChange={setImmutable}
        />
        <Toggle
          label={expansionCopy.text("Auto-extend on custody activity")}
          value={autoExtensionEnabled}
          onChange={setAutoExtensionEnabled}
        />
        {autoExtensionEnabled ? (
          <Field label={expansionCopy.text("Auto-extension window (days)")}>
            <input
              type="number"
              min={1}
              max={36500}
              style={inputStyle}
              value={autoExtensionDays}
              onChange={(e) => setAutoExtensionDays(e.target.value)}
            />
          </Field>
        ) : null}

        <Field label={expansionCopy.text("Change note (required for audit)")}>
          <input
            style={inputStyle}
            value={changeNote}
            onChange={(e) => setChangeNote(e.target.value.slice(0, 2000))}
            placeholder={expansionCopy.text("Initial policy")}
          />
        </Field>

        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            marginTop: 16,
          }}
        >
          <button type="button" style={secondaryButtonStyle} onClick={onCancel}>{expansionCopy.text("Cancel")}</button>
          <button
            type="button"
            style={primaryButtonStyle}
            disabled={busy || !displayName.trim()}
            onClick={submit}
          >
            {busy ? expansionCopy.text("Creating…") : expansionCopy.text("Create policy")}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={fieldLabelStyle}>
      <div style={fieldLabelTextStyle}>{label}</div>
      {children}
    </label>
  );
}

function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label style={toggleStyle}>
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

// -----------------------------------------------------------------------------
// Styles
// -----------------------------------------------------------------------------

const mutedStyle: React.CSSProperties = { fontSize: 13, color: "#64748b" };
const sectionTitleStyle: React.CSSProperties = {
  fontSize: 16,
  fontWeight: 600,
  marginBottom: 8,
};
const navStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 16,
  marginTop: 16,
  marginBottom: 8,
  fontSize: 13,
};
const navLinkStyle: React.CSSProperties = {
  color: "#4338ca",
  fontWeight: 600,
  textDecoration: "none",
};
const monoLinkStyle: React.CSSProperties = {
  fontFamily:
    "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
  fontSize: 12,
  fontWeight: 600,
  color: "#4338ca",
  textDecoration: "none",
};
const effectiveGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
  gap: 16,
};
const inputStyle: React.CSSProperties = {
  padding: "8px 12px",
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  fontSize: 14,
  fontFamily: "inherit",
  color: "#0f172a",
  background: "#fff",
  boxSizing: "border-box",
  width: "100%",
};
const actionRowStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
};
const primaryButtonStyle: React.CSSProperties = {
  padding: "8px 16px",
  fontWeight: 600,
  color: "var(--btn-primary-color)",
  background: "var(--btn-primary-bg)",
  border: 0,
  borderRadius: 8,
  cursor: "pointer",
  fontSize: 14,
};
const secondaryButtonStyle: React.CSSProperties = {
  padding: "6px 12px",
  fontWeight: 500,
  color: "#0f172a",
  background: "#f1f5f9",
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  cursor: "pointer",
  fontSize: 12,
};
const fieldLabelStyle: React.CSSProperties = {
  display: "block",
  marginTop: 12,
};
const fieldLabelTextStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "#334155",
  marginBottom: 4,
};
const toggleStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  marginTop: 12,
  fontSize: 14,
  color: "#334155",
};
const errorBoxStyle: React.CSSProperties = {
  marginTop: 12,
  padding: 12,
  background: "#fef2f2",
  color: "#7f1d1d",
  border: "1px solid #fecaca",
  borderRadius: 8,
  fontSize: 14,
};
const modalBackdropStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(15, 23, 42, 0.6)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  zIndex: 1000,
  padding: 16,
  overflow: "auto",
};
const modalStyle: React.CSSProperties = {
  background: "#fff",
  borderRadius: 12,
  padding: 24,
  width: "100%",
  boxShadow: "0 20px 60px rgba(15, 23, 42, 0.25)",
  maxHeight: "90vh",
  overflow: "auto",
};
const listStyle: React.CSSProperties = {
  listStyle: "none",
  padding: 0,
  margin: "12px 0 0",
};
const versionRowStyle: React.CSSProperties = {
  padding: "12px 0",
  borderBottom: "1px solid #f1f5f9",
};
const preStyle: React.CSSProperties = {
  fontSize: 12,
  fontFamily:
    "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
  background: "#f8fafc",
  padding: 10,
  borderRadius: 6,
  border: "1px solid #e2e8f0",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  marginTop: 4,
};
// Phase Final-Closure — local statusBadgeStyle removed; canonical
// version lives in components/ui/StatusBadge.tsx.
