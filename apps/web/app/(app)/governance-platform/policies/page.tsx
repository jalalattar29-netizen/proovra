"use client";
import { catalogOptionLabel } from "../../../../lib/catalog-option-copy";
import { filterOptionLabel } from "../../../../lib/filter-option-copy";
import {useAdvancedCopy as useExpansionCopy} from "../../../../lib/advanced-copy/use-advanced-copy";

import { useCallback, useEffect, useState } from "react";

import {
  GOVERNANCE_POLICY_KINDS,
  identifierLabel,
  type DepartmentProjection,
  type GovernancePolicyKind,
  type GovernancePolicyProjection,
} from "@proovra/shared";

import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { PageShell, PageHeader, PageSection } from "../../../../components/ui/PageShell";
import { Card } from "../../../../components/ui/Card";
import { Button } from "../../../../components/ui/Button";
import { Badge } from "../../../../components/ui/Badge";
import { DataTable, type DataTableColumn } from "../../../../components/ui/DataTable";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { FilterBar } from "../../../../components/ui/FilterBar";
import { GovernancePolicyForm } from "../../../../components/governance/GovernancePolicyForm";
import { apiFetch, isApiResponseError } from "../../../../lib/api";
import { useWorkspacePermissionAccess } from "../../../../components/governance/governance-action-state";

// PRO-G2Z-02 (WS-ENT) - row actions follow the route's own permission (advisory mirror).
const ROLE_REFUSAL_NOTE = "Your role in this workspace does not include this governance action.";
import { formatUserDate } from "../../../../lib/date";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { useTenantGuard } from "../../../../lib/platform-context";
import { permissionDenialCopy } from "../../../../lib/labels/governanceReviewLabels";
import { PolicyDetailsPanel } from "./_policy-details";

/**
 * PHASE 12B CLUSTER 10 — `GET /v1/governance/policies/effective`.
 *
 * The ORGANIZATION and WORKSPACE legs of the inheritance chain are derived
 * SERVER-side from the caller's resolved workspace; the client may only
 * narrow by department. `scope` echoes what the server actually resolved, so
 * this page never has to (and never does) infer the chain itself.
 */
type EffectivePoliciesResponse = {
  effective: ReadonlyArray<GovernancePolicyProjection>;
  scope: {
    organizationId: string;
    departmentId: string | null;
    workspaceId: string;
  };
};

type ReadFailure = { kind: "denied" | "error"; message: string };

function classifyReadFailure(err: unknown): ReadFailure {
  const e = err as { statusCode?: number };
  if (e?.statusCode === 403 || e?.statusCode === 404) {
    return {
      kind: "denied",
      message:
        "You do not have the governance permission required to resolve the effective policy chain in the current workspace.",
    };
  }
  return {
    kind: "error",
    message: toSafeUserError(err, {
      message: "Unable to resolve the effective policy chain.",
    }).message,
  };
}

type PermissionDenialState = {
  denial: string;
  permission: string | null;
} | null;

export default function PoliciesPage() {
  return (
    <PageRouteGate routeId="workspace.governance_platform">
      <Shell />
    </PageRouteGate>
  );
}

function Shell() {
  const expansionCopy = useExpansionCopy();
  const [rows, setRows] = useState<ReadonlyArray<GovernancePolicyProjection>>([]);
  const [busy, setBusy] = useState(false);
  const permissionAccess = useWorkspacePermissionAccess();
  const [denial, setDenial] = useState<PermissionDenialState>(null);

  // PHASE 12B CLUSTER 10 — tenant generation guard for the effective-chain
  // reads: a response that lands after a workspace switch is dropped.
  const { stamp, isStale } = useTenantGuard();

  const [effective, setEffective] = useState<EffectivePoliciesResponse | null>(
    null,
  );
  const [effectiveFailure, setEffectiveFailure] = useState<ReadFailure | null>(
    null,
  );
  const [kindFilter, setKindFilter] = useState<GovernancePolicyKind | "ALL">(
    "ALL",
  );
  const [departmentFilter, setDepartmentFilter] = useState<string>("");
  const [departments, setDepartments] = useState<
    ReadonlyArray<DepartmentProjection>
  >([]);
  const [departmentsFailed, setDepartmentsFailed] = useState(false);
  // The registry read and the lifecycle actions report their own failures:
  // a failed read is never rendered as "No governance policies defined".
  const [listLoaded, setListLoaded] = useState(false);
  const [listFailure, setListFailure] = useState<string | null>(null);
  const [actionFailure, setActionFailure] = useState<string | null>(null);
  const [selectedPolicyId, setSelectedPolicyId] = useState<string | null>(null);
  const [auditRevision, setAuditRevision] = useState(0);

  const refresh = useCallback(async () => {
    setBusy(true);
    setDenial(null);
    setListFailure(null);
    try {
      const res = await apiFetch("/v1/governance/policies", { method: "GET" });
      setRows((res?.policies ?? []) as ReadonlyArray<GovernancePolicyProjection>);
    } catch (err) {
      setRows([]);
      if (!applyDenial(err, setDenial)) {
        setListFailure(
          toSafeUserError(err, { message: "Unable to load governance policies." }).message,
        );
      }
    } finally {
      setListLoaded(true);
      setBusy(false);
    }
  }, []);

  const activate = useCallback(async (id: string) => {
    setBusy(true);
    setDenial(null);
    setActionFailure(null);
    try {
      await apiFetch(`/v1/governance/policies/${id}/activate`, { method: "POST" });
      await refresh();
      setAuditRevision((v) => v + 1);
    } catch (err) {
      if (!applyDenial(err, setDenial)) {
        setActionFailure(
          toSafeUserError(err, { message: "The policy could not be activated." }).message,
        );
      }
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const deprecate = useCallback(async (id: string) => {
    setBusy(true);
    setDenial(null);
    setActionFailure(null);
    try {
      await apiFetch(`/v1/governance/policies/${id}/deprecate`, { method: "POST" });
      await refresh();
      setAuditRevision((v) => v + 1);
    } catch (err) {
      if (!applyDenial(err, setDenial)) {
        setActionFailure(
          toSafeUserError(err, { message: "The policy could not be deprecated." }).message,
        );
      }
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const loadEffective = useCallback(async () => {
    const captured = stamp();
    setEffective(null);
    setEffectiveFailure(null);
    const params = new URLSearchParams();
    if (kindFilter !== "ALL") params.set("kind", kindFilter);
    if (departmentFilter) params.set("departmentId", departmentFilter);
    const qs = params.toString();
    try {
      const res: EffectivePoliciesResponse = await apiFetch(
        `/v1/governance/policies/effective${qs ? `?${qs}` : ""}`,
        { method: "GET" },
      );
      if (isStale(captured)) return;
      setEffective(res);
    } catch (err) {
      if (isStale(captured)) return;
      setEffectiveFailure(classifyReadFailure(err));
    }
  }, [kindFilter, departmentFilter, stamp, isStale]);

  // Departments only narrow the chain; a failure here must not blank the
  // effective resolution, so it degrades to "no department narrowing".
  const loadDepartments = useCallback(async () => {
    const captured = stamp();
    try {
      const res = await apiFetch("/v1/governance/departments", { method: "GET" });
      if (isStale(captured)) return;
      setDepartments(
        (res?.departments ?? []) as ReadonlyArray<DepartmentProjection>,
      );
      setDepartmentsFailed(false);
    } catch {
      if (isStale(captured)) return;
      setDepartments([]);
      setDepartmentsFailed(true);
    }
  }, [stamp, isStale]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    void loadDepartments();
  }, [loadDepartments]);

  useEffect(() => {
    void loadEffective();
  }, [loadEffective]);

  const selectedPolicy = rows.find((p) => p.id === selectedPolicyId) ?? null;

  const effectiveColumns: DataTableColumn<GovernancePolicyProjection>[] = [
    {
      key: "name",
      header: expansionCopy.text("Name"),
      render: (p) => (
        <span data-effective-policy-row={p.id} data-effective-policy-kind={p.kind}>
          {p.name}
        </span>
      ),
    },
    { key: "kind", header: expansionCopy.text("Kind"), render: (p) => catalogOptionLabel(p.kind, expansionCopy.locale, identifierLabel(p.kind)) },
    { key: "slug", header: expansionCopy.text("Slug"), render: (p) => <code>{p.slug}</code> },
    {
      key: "enforcementMode",
      header: expansionCopy.text("Enforcement"),
      render: (p) => <Badge tone="governance">{p.enforcementMode}</Badge>,
    },
    { key: "version", header: expansionCopy.text("Version"), render: (p) => `v${p.version}` },
    {
      key: "summary",
      header: expansionCopy.text("Summary"),
      render: (p) =>
        p.summary ? (
          <span style={{ fontSize: 12 }}>{p.summary}</span>
        ) : (
          <span style={mutedStyle}>{expansionCopy.text("—")}</span>
        ),
    },
  ];

  const columns: DataTableColumn<GovernancePolicyProjection>[] = [
    {
      key: "name",
      header: expansionCopy.text("Name"),
      render: (p) => (
        <span
          data-governance-policy-row={p.id}
          data-governance-policy-state={p.state}
          data-governance-policy-kind={p.kind}
        >
          {p.name}
        </span>
      ),
    },
    { key: "kind", header: expansionCopy.text("Kind"), render: (p) => catalogOptionLabel(p.kind, expansionCopy.locale, identifierLabel(p.kind)) },
    { key: "slug", header: expansionCopy.text("Slug"), render: (p) => <code>{p.slug}</code> },
    {
      key: "state",
      header: expansionCopy.text("State"),
      render: (p) => <Badge tone="governance">{expansionCopy.text(identifierLabel(p.state))}</Badge>,
    },
    { key: "enforcementMode", header: expansionCopy.text("Enforcement"), render: (p) => p.enforcementMode },
    { key: "version", header: expansionCopy.text("Version"), render: (p) => `v${p.version}` },
    { key: "createdAtUtc", header: expansionCopy.text("Created"), render: (p) => formatUserDate(p.createdAtUtc) },
  ];

  return (
    <PageShell
      data-governance-policies-page
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Governance")}
          title={expansionCopy.text("Governance Policies")}
          subtitle={expansionCopy.text(`Policy registry. Kinds: ${GOVERNANCE_POLICY_KINDS.join(", ")}. Inheritance + override + audit. Enforcement: BLOCK / WARN / AUDIT_ONLY.`)}
          contextStrip={
            <a href="/governance-platform" style={{ fontSize: 12 }}>{expansionCopy.text("← Back to Governance Platform")}</a>
          }
          primaryAction={
            <Button
              variant="enterprise"
              data-governance-policies-refresh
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
      {denial ? (
        <Card
          variant="status"
          tone="risk"
          padding="compact"
          data-permission-denied={denial.denial}
        >
          <strong>{permissionDenialCopy(denial.denial, denial.permission).title}</strong>{" "}
          {permissionDenialCopy(denial.denial, denial.permission).detail}
        </Card>
      ) : null}
      {listFailure ? (
        <Card variant="status" tone="risk" padding="compact" data-governance-policies-failure>
          <span role="alert">{listFailure}</span>
        </Card>
      ) : null}
      {actionFailure ? (
        <Card variant="status" tone="risk" padding="compact" data-governance-policy-action-failure>
          <span role="alert">{actionFailure}</span>
        </Card>
      ) : null}

      {/* PHASE 13 — POST /v1/governance/policies. Activate / deprecate /
          assign / audit all existed; the DRAFT row they act on could only be
          authored through a REST client. */}
      <GovernancePolicyForm
        onCreated={async () => {
          await refresh();
          await loadEffective();
        }}
      />

      {listFailure !== null || denial !== null ? null : (
      <div data-governance-policies-table>
        <DataTable<GovernancePolicyProjection>
          ariaLabel={expansionCopy.text("Governance policies")}
          columns={expansionCopy.columns(columns)}
          rows={rows as GovernancePolicyProjection[]}
          getRowId={(p) => p.id}
          loading={!listLoaded || (busy && rows.length === 0)}
          emptyState={
            <EmptyState
              title={expansionCopy.text("No governance policies defined")}
              purpose="Retention, access and compliance policies for this organization appear here once they are created."
            />
          }
          rowActions={(p) => (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <Button
              variant={selectedPolicyId === p.id ? "enterprise" : "secondary"}
              size="sm"
              data-governance-policy-details-toggle={p.id}
              aria-expanded={selectedPolicyId === p.id}
              aria-controls="governance-policy-details"
              aria-label={expansionCopy.text(`Details for ${p.name}`)}
              onClick={() => setSelectedPolicyId(selectedPolicyId === p.id ? null : p.id)}
            >{expansionCopy.text("Details")}</Button>
            {p.state === "DRAFT" ? (
              <Button
                variant="secondary"
                size="sm"
                data-governance-policy-activate={p.id}
                disabled={!permissionAccess.allows("governance.policy.author")}
                disabledReason={!permissionAccess.allows("governance.policy.author") ? ROLE_REFUSAL_NOTE : undefined}
                onClick={() => void activate(p.id)}
              >{expansionCopy.text("Activate")}</Button>
            ) : p.state === "ACTIVE" ? (
              <Button
                variant="secondary"
                size="sm"
                data-governance-policy-deprecate={p.id}
                disabled={!permissionAccess.allows("governance.policy.author")}
                disabledReason={!permissionAccess.allows("governance.policy.author") ? ROLE_REFUSAL_NOTE : undefined}
                onClick={() => void deprecate(p.id)}
              >{expansionCopy.text("Deprecate")}</Button>
            ) : null}
            </div>
          )}
        />
      </div>
      )}

      {/* Policy details: where it applies, assign it, and its audit trail. */}
      <div id="governance-policy-details">
        {selectedPolicy ? (
          <PolicyDetailsPanel
            key={selectedPolicy.id}
            policy={selectedPolicy}
            departments={departments}
            departmentsFailed={departmentsFailed}
            scope={
              effective
                ? {
                    organizationId: effective.scope.organizationId,
                    workspaceId: effective.scope.workspaceId,
                  }
                : null
            }
            auditRevision={auditRevision}
            onAssigned={loadEffective}
            onClose={() => {
              const id = selectedPolicy.id;
              setSelectedPolicyId(null);
              document
                .querySelector<HTMLButtonElement>(`[data-governance-policy-details-toggle="${id}"]`)
                ?.focus();
            }}
          />
        ) : null}
      </div>

      {/* PHASE 12B CLUSTER 10 — effective policy chain. What actually applies
          after ORGANIZATION → DEPARTMENT → WORKSPACE inheritance and
          overrides are resolved by the engine. This section reports the
          engine's resolution; it never re-derives precedence client-side. */}
      <PageSection
        title={expansionCopy.text("Effective policy")}
        action={
          <FilterBar>
            <FilterBar.Select
              label={expansionCopy.text("Kind")}
              showLabel
              value={kindFilter}
              onChange={(v) => setKindFilter(v as GovernancePolicyKind | "ALL")}
              options={[
                { value: "ALL", label: filterOptionLabel("All kinds", expansionCopy.locale) },
                ...GOVERNANCE_POLICY_KINDS.map((k) => ({ value: k, label: catalogOptionLabel(k, expansionCopy.locale, identifierLabel(k)) })),
              ]}
            />
            <FilterBar.Select
              label={expansionCopy.text("Department")}
              showLabel
              value={departmentFilter}
              onChange={setDepartmentFilter}
              options={[
                { value: "", label: filterOptionLabel("No department narrowing", expansionCopy.locale) },
                ...departments.map((d) => ({ value: d.id, label: d.name })),
              ]}
            />
          </FilterBar>
        }
      >
        {effectiveFailure ? (
          <Card
            variant="status"
            tone="risk"
            padding="compact"
            data-effective-policies-failure={effectiveFailure.kind}
          >
            {effectiveFailure.message}
          </Card>
        ) : (
          <>
            {effective ? (
              <p
                style={{ ...mutedStyle, marginTop: 0 }}
                data-effective-policy-scope-organization={
                  effective.scope.organizationId
                }
                data-effective-policy-scope-workspace={
                  effective.scope.workspaceId
                }
                data-effective-policy-scope-department={
                  effective.scope.departmentId ?? ""
                }
              >{expansionCopy.text("Resolved for organization")}{" "}
                <code data-identifier>{effective.scope.organizationId.slice(0, 8)}{expansionCopy.text("…")}</code>{expansionCopy.text(", workspace ")}<code data-identifier>{effective.scope.workspaceId.slice(0, 8)}{expansionCopy.text("…")}</code>
                {effective.scope.departmentId ? (
                  <>{expansionCopy.text(", department")}{" "}
                    <code data-identifier>{effective.scope.departmentId.slice(0, 8)}{expansionCopy.text("…")}</code>
                  </>
                ) : null}{expansionCopy.text(". Organization and workspace are derived server-side from your active session.")}</p>
            ) : null}
            <div data-effective-policies-table>
              <DataTable<GovernancePolicyProjection>
                ariaLabel={expansionCopy.text("Effective governance policies")}
                columns={expansionCopy.columns(effectiveColumns)}
                rows={(effective?.effective ?? []) as GovernancePolicyProjection[]}
                getRowId={(p) => p.id}
                loading={!effective}
                emptyState={
                  <EmptyState
                    title={expansionCopy.text("No policy applies at this scope")}
                    purpose="No ACTIVE governance policy is assigned anywhere on this inheritance chain, so nothing is enforced at this scope."
                  />
                }
              />
            </div>
          </>
        )}
      </PageSection>
    </PageShell>
  );
}

const mutedStyle: React.CSSProperties = { fontSize: 12, color: "#64748b" };

function applyDenial(
  err: unknown,
  setDenial: (v: PermissionDenialState) => void,
): boolean {
  if (isApiResponseError(err)) {
    const detailsDenial =
      err.details && typeof err.details["denial"] === "string"
        ? (err.details["denial"] as string)
        : null;
    const permission =
      err.details && typeof err.details["permission"] === "string"
        ? (err.details["permission"] as string)
        : null;
    if (err.statusCode === 403 && detailsDenial === "PERMISSION_REQUIRED") {
      setDenial({ denial: detailsDenial, permission });
      return true;
    }
  }
  const generic = err as {
    code?: string;
    statusCode?: number;
    details?: Record<string, unknown>;
  };
  const detailsDenial =
    generic && generic.details && typeof generic.details["denial"] === "string"
      ? (generic.details["denial"] as string)
      : null;
  const permission =
    generic && generic.details && typeof generic.details["permission"] === "string"
      ? (generic.details["permission"] as string)
      : null;
  if (
    generic &&
    generic.statusCode === 403 &&
    detailsDenial === "PERMISSION_REQUIRED"
  ) {
    setDenial({ denial: detailsDenial, permission });
    return true;
  }
  return false;
}
