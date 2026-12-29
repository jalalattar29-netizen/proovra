"use client";
import { confirmationText } from "../../../../lib/confirmation-copy";
import { catalogOptionLabel } from "../../../../lib/catalog-option-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";

/**
 * PROOVRA Phase 3A Elite Closure — Policy Management Console.
 *
 * Enterprise surface for the Redaction Policy Engine. Replaces the
 * Phase 3A Closure "just a settings page" pattern with a real
 * governance console: policy list + versioned editor + version
 * comparison + publish workflow + assignment workflow + audit
 * timeline.
 *
 * Hard rules:
 *   * All writes round-trip through the bounded API; the UI never
 *     assumes server state.
 *   * The publish workflow is presented as a real lifecycle
 *     (DRAFT → IN_REVIEW → APPROVED → PUBLISHED) with action
 *     buttons that gate themselves to the current state.
 *   * Audit timeline is append-only and rendered with the bounded
 *     code list — never as free-form text.
 */

import { redactionRefusalMessage } from "../../../../lib/redaction/refusal";
import { useOptionalPlatformContext } from "../../../../lib/platform-context";
import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  POLICY_ASSIGNMENT_SCOPES,
  REDACTION_DETECTION_KINDS,
  REDACTION_DETECTION_PROVIDERS,
  identifierLabel,
  type PolicyAssignmentScope,
  type RedactionDetectionKind,
  type RedactionDetectionProvider,
} from "@proovra/shared";

import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
// PHASE 12B (Evidence Operations) — product surface for the previously
// unreachable scope ops: GET /v1/redaction/policy/effective,
// GET /v1/redaction/policy/assignments, and the step-up gated
// DELETE /v1/redaction/policy-assignments/:id.
import { PolicyScopePanel } from "../../../../components/redaction/PolicyScopePanel";
import { activateOnKey } from "../../../../components/redaction/region-authoring";
import { apiFetch } from "../../../../lib/api";
import { formatUserDate, formatUserDateTime } from "../../../../lib/date";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { Button } from "../../../../components/ui/Button";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";

type PolicyRow = {
  id: string;
  name: string;
  description: string | null;
  createdByUserId: string;
  createdAt: string;
  archivedAt: string | null;
};

type PolicyVersionRow = {
  id: string;
  versionOrdinal: number;
  state: string;
  authoredByUserId: string;
  approvedByUserId: string | null;
  createdAt: string;
  submittedAtUtc: string | null;
  approvedAtUtc: string | null;
  publishedAtUtc: string | null;
  supersededAtUtc: string | null;
  rationale: string | null;
  document: {
    schemaVersion: string;
    providers: Record<string, boolean>;
    kinds: Record<string, boolean>;
    ruleActions: Record<string, string>;
    customRules: ReadonlyArray<{
      name: string;
      kind: string;
      pattern: string;
      flags?: string;
      rawConfidence: number;
      action: string;
    }>;
  };
};

type AuditRow = {
  id: string;
  code: string;
  policyVersionId: string | null;
  actorUserId: string | null;
  payload: unknown;
  occurredAtUtc: string;
};

export default function PolicyManagementConsolePage() {
  return (
    <PageRouteGate routeId="workspace.review_redaction">
      <PolicyManagementConsole />
    </PageRouteGate>
  );
}

function PolicyManagementConsole() {
  const expansionCopy = useExpansionCopy();
  const activeWorkspaceId = useOptionalPlatformContext()?.activeWorkspaceId ?? null;
  const [policies, setPolicies] = useState<PolicyRow[] | null>(null);
  const [selectedPolicyId, setSelectedPolicyId] = useState<string | null>(null);
  const [versions, setVersions] = useState<PolicyVersionRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [compareLeftId, setCompareLeftId] = useState<string | null>(null);
  const [compareRightId, setCompareRightId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  // A failed read is a failure, never "no policies" / "no activity".
  const [policiesError, setPoliciesError] = useState<string | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  // Batch J — archive (DELETE /v1/redaction/policies/:id).
  const { confirm } = useConfirmAction();
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveResult, setArchiveResult] = useState<
    { tone: "status" | "alert"; text: string } | null
  >(null);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedPolicyId;

  const refreshPolicies = useCallback(async (): Promise<PolicyRow[] | null> => {
    try {
      const r = await apiFetch("/v1/redaction/policies", { method: "GET" });
      const rows = (r?.policies ?? []) as PolicyRow[];
      setPolicies(rows);
      setPoliciesError(null);
      if (!selectedPolicyId && rows.length > 0) {
        setSelectedPolicyId(rows[0].id);
      }
      return rows;
    } catch (err) {
      setPoliciesError(
        toSafeUserError(err, {
          message: "Redaction policies could not be loaded. Refresh to try again.",
        }).message,
      );
      return null;
    }
  }, [selectedPolicyId]);

  const refreshVersionsAndAudit = useCallback(
    async (policyId: string) => {
      try {
        const v = await apiFetch(
          `/v1/redaction/policies/${policyId}/versions`,
          { method: "GET" },
        );
        setVersions((v?.versions ?? []) as PolicyVersionRow[]);
        setVersionsError(null);
      } catch (err) {
        setVersions([]);
        setVersionsError(
          toSafeUserError(err, {
            message: "Policy versions could not be loaded. Refresh to try again.",
          }).message,
        );
      }
      try {
        const a = await apiFetch(
          `/v1/redaction/policies/${policyId}/audit`,
          { method: "GET" },
        );
        setAudit((a?.audit ?? []) as AuditRow[]);
        setAuditError(null);
      } catch (err) {
        setAudit([]);
        setAuditError(
          toSafeUserError(err, {
            message: "The policy audit timeline could not be loaded. Refresh to try again.",
          }).message,
        );
      }
    },
    [],
  );

  useEffect(() => {
    void refreshPolicies();
  }, [refreshPolicies]);

  useEffect(() => {
    if (selectedPolicyId) void refreshVersionsAndAudit(selectedPolicyId);
  }, [selectedPolicyId, refreshVersionsAndAudit]);

  const onCreatePolicy = useCallback(async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      const res = await apiFetch("/v1/redaction/policies", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      setBanner(`Created policy ${name}`);
      setNewName("");
      await refreshPolicies();
      setSelectedPolicyId(res?.policyId ?? null);
    } catch (err) {
      setBanner(redactionRefusalMessage(err, "The policy could not be created."));
    }
  }, [newName, refreshPolicies]);

  // PRO-R3-08 — what the next draft version will say.
  const [draftOffProviders, setDraftOffProviders] = useState<ReadonlySet<string>>(new Set());
  const [draftOffKinds, setDraftOffKinds] = useState<ReadonlySet<string>>(new Set());
  const [draftBlockKinds, setDraftBlockKinds] = useState<ReadonlySet<string>>(new Set());
  const toggleIn = (set: ReadonlySet<string>, key: string): ReadonlySet<string> => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };

  const onCreateVersion = useCallback(async () => {
    if (!selectedPolicyId) return;
    if (policies?.find((p) => p.id === selectedPolicyId)?.archivedAt) return;
    try {
      await apiFetch(`/v1/redaction/policies/${selectedPolicyId}/versions`, {
        method: "POST",
        body: JSON.stringify({
          rationale: "New draft",
          // PRO-R3-08 — the draft carries what the editor below chose: the
          // providers and detection kinds this policy turns OFF, and the
          // kinds whose undecided suggestions block submission/publication.
          document: {
            schemaVersion: "PROOVRA_REDACTION_POLICY_V1",
            providers: Object.fromEntries([...draftOffProviders].map((p) => [p, false])),
            kinds: Object.fromEntries([...draftOffKinds].map((k) => [k, false])),
            ruleActions: Object.fromEntries([...draftBlockKinds].map((k) => [k, "BLOCK_PUBLICATION"])),
            customRules: [],
          },
        }),
      });
      setBanner("New draft version created");
      await refreshVersionsAndAudit(selectedPolicyId);
    } catch (err) {
      setBanner(redactionRefusalMessage(err, "The new version could not be created."));
    }
  }, [selectedPolicyId, policies, refreshVersionsAndAudit, draftOffProviders, draftOffKinds, draftBlockKinds]);

  const onTransitionVersion = useCallback(
    async (
      versionId: string,
      toState:
        | "IN_REVIEW"
        | "APPROVED"
        | "PUBLISHED"
        | "REJECTED"
        | "ROLLED_BACK"
        | "DRAFT",
      rationale?: string,
    ) => {
      try {
        await apiFetch(
          `/v1/redaction/policy-versions/${versionId}/transition`,
          {
            method: "POST",
            body: JSON.stringify({ toState, rationale }),
          },
        );
        setBanner(`Transitioned version to ${toState}`);
        if (selectedPolicyId) await refreshVersionsAndAudit(selectedPolicyId);
      } catch (err) {
        setBanner(redactionRefusalMessage(err, "The version could not be transitioned."));
      }
    },
    [selectedPolicyId, refreshVersionsAndAudit],
  );

  const onAssignVersion = useCallback(
    async (
      versionId: string,
      scope: PolicyAssignmentScope,
      scopeTargetId: string | null,
    ) => {
      if (!selectedPolicyId) return;
      try {
        await apiFetch(
          `/v1/redaction/policies/${selectedPolicyId}/assignments`,
          {
            method: "POST",
            body: JSON.stringify({
              policyVersionId: versionId,
              scope,
              scopeTargetId,
            }),
          },
        );
        setBanner(`Assigned to ${scope}${scopeTargetId ? ` / ${scopeTargetId.slice(0, 8)}…` : ""}`);
        await refreshVersionsAndAudit(selectedPolicyId);
      } catch (err) {
        setBanner(redactionRefusalMessage(err, "The policy version could not be assigned."));
      }
    },
    [selectedPolicyId, refreshVersionsAndAudit],
  );

  const selectedPolicy = useMemo(
    () => policies?.find((p) => p.id === selectedPolicyId) ?? null,
    [policies, selectedPolicyId],
  );
  const selectedArchived = Boolean(selectedPolicy?.archivedAt);

  /**
   * Batch J — DELETE /v1/redaction/policies/:id (redaction.administer).
   * Sets archivedAt and writes POLICY_ARCHIVED to the policy audit. The
   * server answers 409 when the policy is already archived or gone, 403
   * when the caller is not a redaction administrator. Success is announced
   * only after the reread list shows the policy archived.
   */
  const onArchivePolicy = useCallback(async () => {
    const policy = selectedPolicy;
    if (!policy || policy.archivedAt || archiveBusy) return;
    setArchiveResult(null);
    setArchiveBusy(true);
    try {
      const ok = await confirm({
        title: `Archive the policy "${policy.name}"?`,
        description:
          confirmationText("No new versions can be drafted for an archived policy. Existing versions, assignments and the audit timeline are kept. Archiving cannot be undone from this console.", expansionCopy.locale),
        confirmLabel: confirmationText("Archive policy", expansionCopy.locale),
        tone: "danger",
      });
      if (!ok) return;
      try {
        await apiFetch(`/v1/redaction/policies/${encodeURIComponent(policy.id)}`, {
          method: "DELETE",
        });
      } catch (err) {
        const status = (err as { statusCode?: number })?.statusCode;
        setArchiveResult({
          tone: "alert",
          text:
            status === 403
              ? "Only redaction administrators can archive a policy."
              : status === 409
                ? "This policy is already archived or no longer exists. The list has been refreshed."
                : toSafeUserError(err, {
                    message: "The policy could not be archived. Nothing was changed.",
                  }).message,
        });
        if (status === 409) await refreshPolicies();
        return;
      }
      const rows = await refreshPolicies();
      if (selectedRef.current === policy.id) await refreshVersionsAndAudit(policy.id);
      const reread = rows?.find((p) => p.id === policy.id);
      setArchiveResult(
        reread?.archivedAt
          ? { tone: "status", text: `Policy "${policy.name}" archived. The saved list shows it as archived.` }
          : {
              tone: "alert",
              text: rows
                ? "The archive request was sent, but the saved list does not show the policy as archived yet. Refresh before acting on it."
                : "The archive request was sent, but the policy list could not be reloaded to confirm it. Refresh before acting on it.",
            },
      );
    } finally {
      setArchiveBusy(false);
    }
  }, [archiveBusy, confirm, refreshPolicies, refreshVersionsAndAudit, selectedPolicy]);

  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-redaction-policy-console
      style={{
        padding: 20,
        maxWidth: 1320,
        margin: "0 auto",
        color: "#0f172a",
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      <header style={{ marginBottom: 14 }}>
        <h1 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 22, marginBottom: 4, marginTop: 0 }}>{expansionCopy.text("Redaction Policy Management Console")}</h1>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", fontSize: 13, marginTop: 0 }}>{expansionCopy.text("Versioned, audited, scope-aware detection policy. Higher scopes (PROJECT → CASE → WORKSPACE → GLOBAL) override lower; missing keys mean enabled by default.")}</p>
      </header>

      {expansionCopy.text(banner ? (
        <div
          data-redaction-policy-banner
          style={{
            marginBottom: 10,
            padding: "8px 12px",
            borderRadius: 8,
            background: "rgba(15, 23, 42, 0.05)",
            fontSize: 12,
          }}
        >
          {banner}
        </div>
      ) : null)}

      <section
        data-redaction-policy-create
        style={{
          display: "flex",
          gap: 8,
          marginBottom: 14,
          alignItems: "center",
        }}
      >
        <input
          data-redaction-policy-create-name
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder={expansionCopy.text("New policy name")}
          style={{
            flex: 1,
            padding: "7px 10px",
            border: "1px solid #cbd5e1",
            borderRadius: 8,
            fontSize: 12,
          }}
        />
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          data-redaction-policy-create-submit
          onClick={onCreatePolicy}
          disabled={!newName.trim()}
          title={expansionCopy.text(!newName.trim() ? "Enter a name for the policy." : undefined)}
          style={primaryButton}
        >{expansionCopy.text("New policy")}</button>
      </section>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "240px 1fr",
          gap: 14,
        }}
      >
        <aside>
          <PolicyList
            policies={policies}
            error={policiesError}
            selectedId={selectedPolicyId}
            onSelect={setSelectedPolicyId}
          />
        </aside>

        <div style={{ display: "grid", gap: 12, minWidth: 0 }}>
          {selectedPolicyId ? (
            <>
              <section
                data-redaction-policy-archive
                aria-label={expansionCopy.text("Selected policy")}
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  padding: 10,
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 8,
                  alignItems: "center",
                  overflowWrap: "anywhere",
                }}
              >
                <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 13 }}>
                  {expansionCopy.text(selectedPolicy?.name ?? "Selected policy")}
                </strong>
                {expansionCopy.text(selectedArchived && selectedPolicy?.archivedAt ? (
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-redaction-policy-archived-badge style={{ fontSize: 11 }}>{expansionCopy.text("Archived ")}{formatUserDate(selectedPolicy.archivedAt)}
                  </span>
                ) : null)}
                <span style={{ flex: "1 1 auto" }} />
                <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  size="sm"
                  variant="destructive"
                  loading={archiveBusy}
                  disabled={!selectedPolicy || selectedArchived}
                  disabledReason={
                    !selectedPolicy
                      ? "Load the policy list before archiving."
                      : selectedArchived
                        ? "This policy is already archived."
                        : undefined
                  }
                  onClick={() => void onArchivePolicy()}
                  data-redaction-policy-archive-submit
                >{expansionCopy.text("Archive policy")}</Button>
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 11, margin: 0, flexBasis: "100%" }}>{expansionCopy.text("Only redaction administrators can archive a policy. An archived policy keeps its versions and audit timeline but accepts no new drafts.")}</p>
                {expansionCopy.text(archiveResult ? (
                  <p
                    role={archiveResult.tone}
                    data-redaction-policy-archive-result={archiveResult.tone}
                    style={{ fontSize: 12, margin: 0, flexBasis: "100%" }}
                  >
                    {archiveResult.text}
                  </p>
                ) : null)}
              </section>
              {expansionCopy.text(!selectedArchived ? (
                <details
                  data-redaction-policy-draft-editor
                  style={{
                    background: "#fff",
                    border: "1px solid rgba(15, 23, 42, 0.08)",
                    borderRadius: 10,
                    padding: 10,
                    fontSize: 12,
                  }}
                >
                  <summary style={{ cursor: "pointer", fontWeight: 600 }}>{expansionCopy.text("Contents of the next draft version")}</summary>
                  <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", margin: "6px 0" }}>{expansionCopy.text("A policy turns detection providers and detection kinds off, and can stop a version from being submitted or published while a suggestion of a chosen kind is still undecided. It applies where it is assigned: everywhere, this workspace, or one project. Tick what this version should do, then choose Draft new version.")}</p>
                  {expansionCopy.text((
                    [
                      ["Providers turned off", REDACTION_DETECTION_PROVIDERS, draftOffProviders, setDraftOffProviders, "provider-off"],
                      ["Detection kinds turned off", REDACTION_DETECTION_KINDS, draftOffKinds, setDraftOffKinds, "kind-off"],
                      ["Kinds that block submission while undecided", REDACTION_DETECTION_KINDS, draftBlockKinds, setDraftBlockKinds, "kind-block"],
                    ] as const
                  ).map(([legend, values, chosen, setChosen, name]) => (
                    <fieldset key={name} style={{ border: 0, padding: 0, margin: "6px 0" }}>
                      <legend style={{ fontWeight: 600, padding: 0 }}>{legend}</legend>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px" }}>
                        {expansionCopy.text(values.map((v) => (
                          <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} key={v} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                            <input
                              type="checkbox"
                              data-redaction-policy-draft={`${name}:${v}`}
                              checked={chosen.has(v)}
                              onChange={() => setChosen(toggleIn(chosen, v))}
                            />
                            {expansionCopy.text(identifierLabel(v))}
                          </label>
                        )))}
                      </div>
                    </fieldset>
                  )))}
                </details>
              ) : null)}
              <PolicyVersionsPanel
                policyId={selectedPolicyId}
                archived={selectedArchived}
                error={versionsError}
                versions={versions}
                onCreateVersion={onCreateVersion}
                onTransition={onTransitionVersion}
                onAssign={onAssignVersion}
                workspaceId={activeWorkspaceId ?? null}
                onCompare={(left, right) => {
                  setCompareLeftId(left);
                  setCompareRightId(right);
                }}
              />
              <PolicyComparisonPanel
                versions={versions}
                leftId={compareLeftId}
                rightId={compareRightId}
              />
              {/* PHASE 12B — live assignments + server-resolved effective
                  policy, with step-up + version-concurrency guarded
                  withdrawal. */}
              <PolicyScopePanel
                onAssignmentsChanged={() => {
                  if (selectedPolicyId) {
                    void refreshVersionsAndAudit(selectedPolicyId);
                  }
                }}
              />
              <PolicyAuditPanel audit={audit} error={auditError} />
            </>
          ) : (
            <div
              data-redaction-policy-empty
              style={{
                padding: 20,
                background: "#fff",
                border: "1px solid rgba(15, 23, 42, 0.08)",
                borderRadius: 10,
                color: "#475569",
                fontSize: 13,
              }}
            >{expansionCopy.text("Create a policy to begin.")}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function PolicyList({
  policies,
  error,
  selectedId,
  onSelect,
}: {
  policies: PolicyRow[] | null;
  error: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-redaction-policy-list
      style={{
        background: "#fff",
        border: "1px solid rgba(15, 23, 42, 0.08)",
        borderRadius: 10,
        padding: 10,
      }}
    >
      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 13 }}>{expansionCopy.text("Policies")}</strong>
      {expansionCopy.text(error ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="alert" data-redaction-policy-list-error style={{ fontSize: 12 }}>
          {expansionCopy.text(error)}
        </p>
      ) : null)}
      {expansionCopy.text(policies === null ? (
        error ? null : <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("Loading…")}</p>
      ) : policies.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("No policies yet.")}</p>
      ) : (
        <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
          {expansionCopy.text(policies.map((p) => (
            <li
              key={p.id}
              data-redaction-policy-row={p.id}
              onClick={() => onSelect(p.id)}
              // PRO-R3-18 — a selectable row is a keyboard-reachable button.
              role="button"
              tabIndex={0}
              aria-pressed={selectedId === p.id}
              onKeyDown={activateOnKey(() => onSelect(p.id))}
              style={{
                padding: 8,
                marginBottom: 4,
                borderRadius: 8,
                border:
                  selectedId === p.id
                    ? "1px solid #0f172a"
                    : "1px solid #e2e8f0",
                background:
                  selectedId === p.id ? "rgba(15, 23, 42, 0.04)" : "#fff",
                cursor: "pointer",
                fontSize: 12,
              }}
            >
              <strong>{p.name}</strong>
              <div style={{ color: "#475569", fontSize: 11 }}>
                {formatUserDate(p.createdAt)}
                {expansionCopy.text(p.archivedAt ? " · Archived" : "")}
              </div>
            </li>
          )))}
        </ul>
      ))}
    </section>
  );
}

function PolicyVersionsPanel({
  policyId,
  archived,
  error,
  versions,
  onCreateVersion,
  onTransition,
  onAssign,
  onCompare,
  workspaceId = null,
}: {
  /** B5B-F-202 — the active workspace: the WORKSPACE scope's target. */
  workspaceId?: string | null;
  policyId: string;
  archived: boolean;
  error: string | null;
  versions: PolicyVersionRow[];
  onCreateVersion: () => void;
  onTransition: (
    versionId: string,
    toState:
      | "IN_REVIEW"
      | "APPROVED"
      | "PUBLISHED"
      | "REJECTED"
      | "ROLLED_BACK"
      | "DRAFT",
    rationale?: string,
  ) => void;
  onAssign: (
    versionId: string,
    scope: PolicyAssignmentScope,
    scopeTargetId: string | null,
  ) => void;
  onCompare: (left: string | null, right: string | null) => void;
}) {
  const expansionCopy = useExpansionCopy();
  void policyId;
  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-redaction-policy-versions
      style={{
        background: "#fff",
        border: "1px solid rgba(15, 23, 42, 0.08)",
        borderRadius: 10,
        padding: 10,
      }}
    >
      <header style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 13 }}>{expansionCopy.text("Versions")}</strong>
        <span style={{ flex: 1 }} />
        <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          size="sm"
          variant="primary"
          data-redaction-policy-version-new
          onClick={onCreateVersion}
          disabled={archived}
          disabledReason={
            archived ? "This policy is archived, so no new versions can be drafted." : undefined
          }
        >{expansionCopy.text("+ Draft new version")}</Button>
      </header>
      {error ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="alert" data-redaction-policy-versions-error style={{ fontSize: 12 }}>
          {expansionCopy.text(error)}
        </p>
      ) : versions.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("No versions yet.")}</p>
      ) : (
        <table
          data-redaction-policy-versions-table
          style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}
        >
          <thead>
            <tr style={{ textAlign: "left", color: "#475569" }}>
              <th style={th}>{expansionCopy.text("Ord.")}</th>
              <th style={th}>{expansionCopy.text("State")}</th>
              <th style={th}>{expansionCopy.text("Author")}</th>
              <th style={th}>{expansionCopy.text("Approver")}</th>
              <th style={th}>{expansionCopy.text("Published")}</th>
              <th style={th}>{expansionCopy.text("Actions")}</th>
              <th style={th}>{expansionCopy.text("Assign")}</th>
              <th style={th}>{expansionCopy.text("Compare")}</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((v) => (
              <tr
                key={v.id}
                data-redaction-policy-version-row={v.id}
                data-redaction-policy-version-state={v.state}
              >
                <td style={td}>{expansionCopy.text("v")}{v.versionOrdinal}</td>
                <td style={td}>
                  <Chip label={expansionCopy.text(identifierLabel(v.state))} tone={stateTone(v.state)} />
                </td>
                <td style={td}>
                  <code>{expansionCopy.text(v.authoredByUserId.slice(0, 8))}{expansionCopy.text("…")}</code>
                </td>
                <td style={td}>
                  {expansionCopy.text(v.approvedByUserId ? (
                    <code>{expansionCopy.text(v.approvedByUserId.slice(0, 8))}{expansionCopy.text("…")}</code>
                  ) : (
                    "—"
                  ))}
                </td>
                <td style={td}>
                  {expansionCopy.text(v.publishedAtUtc
                    ? formatUserDate(v.publishedAtUtc)
                    : "—")}
                </td>
                <td style={td}>
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                    {expansionCopy.text(v.state === "DRAFT" ? (
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        data-redaction-policy-submit={v.id}
                        onClick={() => onTransition(v.id, "IN_REVIEW")}
                        style={smallActionBlue}
                      >{expansionCopy.text("Submit")}</button>
                    ) : null)}
                    {expansionCopy.text(v.state === "IN_REVIEW" ? (
                      <>
                        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          type="button"
                          data-redaction-policy-approve={v.id}
                          onClick={() => onTransition(v.id, "APPROVED")}
                          style={smallActionGreen}
                        >{expansionCopy.text("Approve")}</button>
                        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          type="button"
                          data-redaction-policy-reject={v.id}
                          onClick={() =>
                            onTransition(v.id, "REJECTED", "Operator reject")
                          }
                          style={smallActionRed}
                        >{expansionCopy.text("Reject")}</button>
                      </>
                    ) : null)}
                    {expansionCopy.text(v.state === "APPROVED" ? (
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        data-redaction-policy-publish={v.id}
                        onClick={() => onTransition(v.id, "PUBLISHED")}
                        style={smallActionBlue}
                      >{expansionCopy.text("Publish")}</button>
                    ) : null)}
                    {expansionCopy.text(v.state === "PUBLISHED" ? (
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        data-redaction-policy-rollback={v.id}
                        onClick={() =>
                          onTransition(v.id, "ROLLED_BACK", "Operator rollback")
                        }
                        style={smallActionRed}
                      >{expansionCopy.text("Roll back")}</button>
                    ) : null)}
                  </div>
                </td>
                <td style={td}>
                  {v.state === "PUBLISHED" ? (
                    <AppListbox
                      value={null}
                      placeholder={expansionCopy.text("Assign to…")}
                      ariaLabel={expansionCopy.text("Assign this policy version")}
                      // B5B-F-202 — every scope offered is bound: GLOBAL takes no
                      // target, WORKSPACE the active workspace. CASE and PROJECT
                      // need a chosen id, which the scope panel below collects;
                      // this quick menu no longer sends them with a null target
                      // (always refused, 409 POLICY_REJECTED).
                      options={POLICY_ASSIGNMENT_SCOPES.filter(
                        (s) => s === "GLOBAL" || (s === "WORKSPACE" && !!workspaceId),
                      ).map((s) => ({ value: s, label: catalogOptionLabel(s, expansionCopy.locale, identifierLabel(s)) }))}
                      onChange={(scope) => onAssign(v.id, scope, scope === "WORKSPACE" ? workspaceId : null)}
                      style={{ minWidth: 130 }}
                      triggerProps={{ "data-redaction-policy-assign-scope": v.id }}
                    />
                  ) : (
                    "—"
                  )}
                </td>
                <td style={td}>
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    data-redaction-policy-compare-left={v.id}
                    onClick={() => onCompare(v.id, null)}
                    style={subtleButton}
                  >{expansionCopy.text("L")}</button>
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    data-redaction-policy-compare-right={v.id}
                    onClick={() => onCompare(null, v.id)}
                    style={subtleButton}
                  >{expansionCopy.text("R")}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function PolicyComparisonPanel({
  versions,
  leftId,
  rightId,
}: {
  versions: PolicyVersionRow[];
  leftId: string | null;
  rightId: string | null;
}) {
  const expansionCopy = useExpansionCopy();
  const left = useMemo(
    () => versions.find((v) => v.id === leftId) ?? null,
    [versions, leftId],
  );
  const right = useMemo(
    () => versions.find((v) => v.id === rightId) ?? null,
    [versions, rightId],
  );
  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-redaction-policy-compare
      style={{
        background: "#fff",
        border: "1px solid rgba(15, 23, 42, 0.08)",
        borderRadius: 10,
        padding: 10,
      }}
    >
      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 13 }}>{expansionCopy.text("Version comparison")}</strong>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 10,
          marginTop: 8,
        }}
      >
        <CompareColumn label={expansionCopy.text("Left")} version={left} />
        <CompareColumn label={expansionCopy.text("Right")} version={right} />
      </div>
    </section>
  );
}

function CompareColumn({
  label,
  version,
}: {
  label: string;
  version: PolicyVersionRow | null;
}) {
  const expansionCopy = useExpansionCopy();
  if (!version) {
    return (
      <div
        data-redaction-policy-compare-empty={label}
        style={{
          padding: 8,
          border: "1px dashed rgba(15, 23, 42, 0.18)",
          borderRadius: 8,
          color: "#475569",
          fontSize: 11,
        }}
      >{expansionCopy.text("Pick a version using the ")}{label}{expansionCopy.text(" button to compare.")}</div>
    );
  }
  const providersDisabled = Object.entries(version.document.providers ?? {})
    .filter(([, v]) => v === false)
    .map(([k]) => k);
  const kindsDisabled = Object.entries(version.document.kinds ?? {})
    .filter(([, v]) => v === false)
    .map(([k]) => k);
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-redaction-policy-compare-col={label}
      data-redaction-policy-compare-version={version.id}
      style={{
        padding: 8,
        border: "1px solid rgba(15, 23, 42, 0.1)",
        borderRadius: 8,
        fontSize: 11,
      }}
    >
      <div>
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("v")}{version.versionOrdinal}</strong>{expansionCopy.text(" · ")}{expansionCopy.text(identifierLabel(version.state))}
      </div>
      <div style={{ color: "#475569" }}>{expansionCopy.text("Providers disabled: ")}{expansionCopy.text(providersDisabled.join(", ") || "—")}
      </div>
      <div style={{ color: "#475569" }}>{expansionCopy.text("Kinds disabled: ")}{expansionCopy.text(kindsDisabled.join(", ") || "—")}
      </div>
      <div style={{ color: "#475569" }}>{expansionCopy.text("Custom rules: ")}{version.document.customRules.length}
      </div>
      <div style={{ color: "#475569" }}>{expansionCopy.text("Schema: ")}{version.document.schemaVersion}
      </div>
    </div>
  );
}

function PolicyAuditPanel({
  audit,
  error,
}: {
  audit: ReadonlyArray<AuditRow>;
  error: string | null;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-redaction-policy-audit
      style={{
        background: "#fff",
        border: "1px solid rgba(15, 23, 42, 0.08)",
        borderRadius: 10,
        padding: 10,
      }}
    >
      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 13 }}>{expansionCopy.text("Audit timeline")}</strong>
      {expansionCopy.text(error ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="alert" data-redaction-policy-audit-error style={{ fontSize: 12 }}>
          {expansionCopy.text(error)}
        </p>
      ) : audit.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("No activity yet.")}</p>
      ) : (
        <ul
          data-redaction-policy-audit-list
          style={{ margin: "6px 0 0", padding: 0, listStyle: "none" }}
        >
          {expansionCopy.text(audit.map((a) => (
            <li
              key={a.id}
              data-redaction-policy-audit-row={a.code}
              style={{
                padding: "4px 0",
                borderTop: "1px solid #f1f5f9",
                fontSize: 11,
                display: "flex",
                gap: 8,
              }}
            >
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ minWidth: 220 }}>
                {expansionCopy.text(identifierLabel(a.code))} <code data-identifier>{a.code}</code>
              </span>
              <span style={{ color: "#475569" }}>
                {formatUserDateTime(a.occurredAtUtc)}
              </span>
              {expansionCopy.text(a.policyVersionId ? (
                <code style={{ color: "#475569" }}>{expansionCopy.text("v:")}{expansionCopy.text(a.policyVersionId.slice(0, 8))}{expansionCopy.text("…")}</code>
              ) : null)}
            </li>
          )))}
        </ul>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Bounded styling
// ---------------------------------------------------------------------------

function Chip({
  label,
  tone,
}: {
  label: string;
  tone: "ok" | "info" | "muted" | "warn";
}) {
  const expansionCopy = useExpansionCopy();
  const palette = {
    ok: { bg: "rgba(34, 197, 94, 0.12)", fg: "#166534" },
    info: { bg: "rgba(59, 130, 246, 0.1)", fg: "#1e3a8a" },
    muted: { bg: "rgba(15, 23, 42, 0.06)", fg: "#0f172a" },
    warn: { bg: "rgba(239, 68, 68, 0.1)", fg: "#7f1d1d" },
  }[tone];
  return (
    <span data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      style={{
        padding: "1px 6px",
        borderRadius: 999,
        background: palette.bg,
        color: palette.fg,
        fontSize: 10,
        fontWeight: 600,
      }}
    >
      {label}
    </span>
  );
}

function stateTone(state: string): "ok" | "info" | "muted" | "warn" {
  switch (state) {
    case "PUBLISHED":
      return "ok";
    case "APPROVED":
    case "IN_REVIEW":
      return "info";
    case "REJECTED":
    case "ROLLED_BACK":
      return "warn";
    default:
      return "muted";
  }
}

const primaryButton = {
  padding: "6px 12px",
  border: "1px solid var(--btn-primary-border)",
  background: "var(--btn-primary-bg)",
  color: "#fafafa",
  fontWeight: 600,
  fontSize: 12,
  borderRadius: 8,
  cursor: "pointer",
} as const;
const smallActionBlue = {
  padding: "3px 8px",
  border: "1px solid #1e3a8a",
  background: "#1e3a8a",
  color: "#fff",
  fontSize: 10,
  borderRadius: 6,
  cursor: "pointer",
} as const;
const smallActionGreen = {
  padding: "3px 8px",
  border: "1px solid #16a34a",
  background: "#16a34a",
  color: "#fff",
  fontSize: 10,
  borderRadius: 6,
  cursor: "pointer",
} as const;
const smallActionRed = {
  padding: "3px 8px",
  border: "1px solid #dc2626",
  background: "#fff",
  color: "#dc2626",
  fontSize: 10,
  borderRadius: 6,
  cursor: "pointer",
} as const;
const subtleButton = {
  padding: "3px 8px",
  border: "1px solid #cbd5e1",
  background: "#fff",
  color: "#0f172a",
  fontSize: 10,
  borderRadius: 6,
  cursor: "pointer",
  marginRight: 4,
} as const;
const th = { padding: "6px 8px", borderBottom: "1px solid #e2e8f0" } as const;
const td = { padding: "6px 8px", borderBottom: "1px solid #f1f5f9" } as const;

// Compile-time guard — keep the bounded catalogs referenced.
const _PROVIDERS: readonly RedactionDetectionProvider[] =
  REDACTION_DETECTION_PROVIDERS;
const _KINDS: readonly RedactionDetectionKind[] = REDACTION_DETECTION_KINDS;
void _PROVIDERS;
void _KINDS;
