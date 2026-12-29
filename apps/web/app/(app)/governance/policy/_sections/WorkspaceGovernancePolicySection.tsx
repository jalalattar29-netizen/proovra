"use client";
import { filterOptionLabel } from "../../../../../lib/filter-option-copy";
import {useAdvancedCopy as useExpansionCopy} from "../../../../../lib/advanced-copy/use-advanced-copy";

/**
 * PHASE 12B CLUSTER 9 — Workspace Governance Policy section.
 *
 * This is the product surface for `GET/PUT /v1/governance/policy`
 * (`WorkspaceGovernancePolicy`): retention default, evidence-deletion mode,
 * the legal-hold / publication approval gates, the review-before-export gates,
 * intake switches and the three download switches. Until now those controls
 * existed only in the API — the database could say "deletion DISABLED" and no
 * operator had a way to see or set it.
 *
 * IT IS NOT THE REVIEWER SLA POLICY. The surrounding page administers
 * `/v1/reviewer-ops/sla-policy`, which is a DIFFERENT engine with different
 * fields and a different write contract. The two are mounted side by side and
 * share no state, no fetch and no save button on purpose: merging them would
 * mean one Save writing two unrelated policy stores.
 *
 * THE CLIENT HOLDS NO POLICY AUTHORITY
 *   * It renders the server's values and submits a patch + `expectedVersion`.
 *   * It never computes an effective policy, never decides a permission, and
 *     never assumes a save succeeded — `server` is only ever replaced by a
 *     response body.
 *   * A stale `expectedVersion` comes back as 409 POLICY_VERSION_CONFLICT with
 *     zero mutation; the operator is told the policy changed and offered a
 *     reload rather than being allowed to overwrite.
 *   * Switching workspace discards both local edits and any in-flight
 *     response (see `contextRef`), so a late reply can never paint one
 *     workspace's policy under another workspace's heading.
 */

import { AppListbox } from "../../../../../components/app-primitives/AppListbox";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { apiFetch } from "../../../../../lib/api";
import { notifyApiError } from "../../../../../lib/feedback/notify";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { useActiveWorkspaceId, useCan } from "../../../../../lib/platform-context";
import { useToast } from "../../../../../components/ui";
import { Button } from "../../../../../components/ui/Button";
import { Card } from "../../../../../components/ui/Card";
import { PageSection } from "../../../../../components/ui/PageShell";
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../../components/identity-security/StepUpModal";

// ---------------------------------------------------------------------------
// Wire shapes — mirrors of the server projection. Read-only to this file.
// ---------------------------------------------------------------------------

type EvidenceDeletionMode = "ALLOWED" | "ADMIN_ONLY" | "DISABLED";

type WorkspaceGovernancePolicy = {
  defaultRetentionDays: number | null;
  evidenceDeletionMode: EvidenceDeletionMode;
  requireLegalHoldApprovalForDeletion: boolean;
  requireReviewBeforeReport: boolean;
  requireReviewBeforePackage: boolean;
  requireReviewBeforePublicVerify: boolean;
  allowExternalIntake: boolean;
  allowAnonymousIntake: boolean;
  allowPublicVerify: boolean;
  allowPackageDownload: boolean;
  allowReportDownload: boolean;
  allowOriginalDownload: boolean;
  requirePublicationApproval: boolean;
  requireLegalHoldReleaseApproval: boolean;
  /** "workspace_row" when a row exists, "default" when the workspace has none. */
  source: "workspace_row" | "default";
};

type PolicyEnvelope = {
  policy: WorkspaceGovernancePolicy;
  /** Concurrency token. 0 = no policy row exists yet. */
  version: number;
};

type BooleanFieldKey =
  | "requireLegalHoldApprovalForDeletion"
  | "requireReviewBeforeReport"
  | "requireReviewBeforePackage"
  | "requireReviewBeforePublicVerify"
  | "allowExternalIntake"
  | "allowAnonymousIntake"
  | "allowPublicVerify"
  | "allowPackageDownload"
  | "allowReportDownload"
  | "allowOriginalDownload"
  | "requirePublicationApproval"
  | "requireLegalHoldReleaseApproval";

type Draft = Partial<
  Pick<WorkspaceGovernancePolicy, "defaultRetentionDays" | "evidenceDeletionMode"> &
    Record<BooleanFieldKey, boolean>
>;

type LoadState =
  | { kind: "loading" }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string }
  | { kind: "ready"; envelope: PolicyEnvelope };

const DELETION_MODES: ReadonlyArray<{
  value: EvidenceDeletionMode;
  label: string;
  hint: string;
}> = [
  {
    value: "ALLOWED",
    label: "Allowed",
    hint: "Anyone with delete permission can delete a record.",
  },
  {
    value: "ADMIN_ONLY",
    label: "Owners and admins only",
    hint: "Delete permission is not enough — the actor must also be an owner or admin.",
  },
  {
    value: "DISABLED",
    label: "Disabled",
    hint: "No one can delete a record through the product, regardless of role.",
  },
];

type BooleanGroup = {
  title: string;
  description: string;
  fields: ReadonlyArray<{ key: BooleanFieldKey; label: string; hint: string }>;
};

const BOOLEAN_GROUPS: ReadonlyArray<BooleanGroup> = [
  {
    title: "Approval gates",
    description:
      "When on, the action cannot complete until the approval it names has been recorded.",
    fields: [
      {
        key: "requireLegalHoldApprovalForDeletion",
        label: "Require legal-hold approval before deletion",
        hint: "A record covered by a legal hold needs an explicit approval before deletion is even attempted.",
      },
      {
        key: "requireLegalHoldReleaseApproval",
        label: "Require approval to release a legal hold",
        hint: "Releasing a hold needs a recorded approval, not just the permission to release it.",
      },
      {
        key: "requirePublicationApproval",
        label: "Require approval before publishing to public verify",
        hint: "Publishing a record for outside verification needs a recorded approval first.",
      },
    ],
  },
  {
    title: "Review gates",
    description:
      "When on, a record must have completed internal review before it can leave the workspace in that form.",
    fields: [
      {
        key: "requireReviewBeforeReport",
        label: "Require review before generating a report",
        hint: "",
      },
      {
        key: "requireReviewBeforePackage",
        label: "Require review before generating a verification package",
        hint: "",
      },
      {
        key: "requireReviewBeforePublicVerify",
        label: "Require review before publishing to public verify",
        hint: "",
      },
    ],
  },
  {
    title: "Intake",
    description:
      "Controls whether this workspace can collect records from people outside it.",
    fields: [
      {
        key: "allowExternalIntake",
        label: "Allow external intake links",
        hint: "Turning this off blocks every intake link, including named-contributor links.",
      },
      {
        key: "allowAnonymousIntake",
        label: "Allow anonymous and pseudonymous intake",
        hint: "Applies only while external intake is allowed.",
      },
    ],
  },
  {
    title: "What can leave the workspace",
    description:
      "Each switch is enforced on the server for every download and publication attempt.",
    fields: [
      {
        key: "allowReportDownload",
        label: "Allow report download",
        hint: "",
      },
      {
        key: "allowPackageDownload",
        label: "Allow verification package download",
        hint: "",
      },
      {
        key: "allowOriginalDownload",
        label: "Allow original file download",
        hint: "",
      },
      {
        key: "allowPublicVerify",
        label: "Allow public verification pages",
        hint: "Turning this off does not unpublish existing pages — it blocks new publication.",
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------

export function WorkspaceGovernancePolicySection() {
  const expansionCopy = useExpansionCopy();
  // Server-projected workspace context. Never client-inferred.
  const workspaceId = useActiveWorkspaceId();
  // Server-projected capability. Affordance ONLY — the API is the authority
  // and re-decides on every request.
  const canManage = useCan("GOVERNANCE_ACT");
  const { addToast } = useToast();
  const stepUp = useStepUpAction({ teamId: workspaceId });

  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [draft, setDraft] = useState<Draft>({});
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);

  /**
   * STALE-CONTEXT REJECTION. Bumped on every workspace change and every
   * deliberate reload; an async continuation whose token no longer matches
   * writes nothing. Without this, a slow response for workspace A can land
   * after the operator has switched to workspace B.
   */
  const contextRef = useRef(0);

  const load = useCallback(
    async (reason: "initial" | "reload") => {
      if (!workspaceId) return;
      const token = ++contextRef.current;
      setState({ kind: "loading" });
      setDraft({});
      setConflict(false);
      try {
        // apiFetch returns the PARSED body and throws on non-2xx.
        const res = (await apiFetch("/v1/governance/policy", {
          method: "GET",
        })) as PolicyEnvelope | null;
        if (token !== contextRef.current) return;
        if (!res || !res.policy) {
          setState({
            kind: "error",
            message: toSafeUserError(
              { code: "PARSE_ERROR" },
              { message: "Could not read the workspace governance policy." },
            ).message,
          });
          return;
        }
        setState({
          kind: "ready",
          envelope: { policy: res.policy, version: res.version ?? 0 },
        });
        if (reason === "reload") {
          addToast("Loaded the latest saved policy.", "info");
        }
      } catch (err) {
        if (token !== contextRef.current) return;
        const safe = toSafeUserError(err, {
          message: "Could not load the workspace governance policy.",
        });
        const code = (err as { code?: string }).code ?? "";
        const status = (err as { statusCode?: number }).statusCode ?? 0;
        const denied =
          status === 401 ||
          status === 403 ||
          status === 404 ||
          code === "FORBIDDEN" ||
          code === "UNAUTHORIZED";
        setState(
          denied
            ? { kind: "denied", message: safe.message }
            : { kind: "error", message: safe.message },
        );
      }
    },
    [workspaceId, addToast],
  );

  // Workspace switch (or first mount) — discard everything local and re-read.
  useEffect(() => {
    contextRef.current += 1;
    setDraft({});
    setConflict(false);
    if (!workspaceId) {
      setState({ kind: "loading" });
      return;
    }
    void load("initial");
  }, [workspaceId, load]);

  const serverPolicy = state.kind === "ready" ? state.envelope.policy : null;

  /** Only the fields whose draft value genuinely differs from the server. */
  const patch = useMemo<Draft>(() => {
    if (!serverPolicy) return {};
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(draft)) {
      if (value === undefined) continue;
      if (value !== serverPolicy[key as keyof WorkspaceGovernancePolicy]) {
        out[key] = value;
      }
    }
    return out as Draft;
  }, [draft, serverPolicy]);

  const changedFields = Object.keys(patch);
  const dirty = changedFields.length > 0;

  const reset = useCallback(() => {
    setDraft({});
    setConflict(false);
  }, []);

  const save = useCallback(async () => {
    if (state.kind !== "ready" || !dirty) return;
    const token = contextRef.current;
    const expectedVersion = state.envelope.version;
    setBusy(true);
    setConflict(false);
    try {
      const res = (await stepUp.runStepUpAction(async (headers) =>
        apiFetch("/v1/governance/policy", {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...(headers ?? {}) },
          // No workspace subject in the body — the server derives it.
          body: JSON.stringify({ expectedVersion, ...patch }),
        }),
      )) as PolicyEnvelope | null;
      if (token !== contextRef.current) return;
      if (!res || !res.policy) {
        // Never assume the save landed. Re-read instead of guessing.
        await load("reload");
        return;
      }
      setState({
        kind: "ready",
        envelope: { policy: res.policy, version: res.version ?? 0 },
      });
      setDraft({});
      addToast("Governance policy saved.", "success");
    } catch (err) {
      if (token !== contextRef.current) return;
      const code = (err as { code?: string }).code ?? "";
      if (code === "STEP_UP_CANCEL") {
        // The operator declined the challenge. Nothing was written and their
        // edits are still on screen — that is not an error to report.
        return;
      }
      if (code === "POLICY_VERSION_CONFLICT") {
        setConflict(true);
        return;
      }
      notifyApiError(addToast, err, {
        message: "Could not save the workspace governance policy.",
      });
    } finally {
      setBusy(false);
    }
  }, [state, dirty, patch, stepUp, addToast, load]);

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  const description = expansionCopy.locale === "de"
    ? "Regeln für Aufbewahrung, Löschung und Freigabe in diesem Arbeitsbereich. Der Server prüft die Einstellungen bei jedem Vorgang. Hier können Sie die Werte einsehen und ändern."
    : "Preservation, deletion and release controls for this workspace. " +
    "Every switch here is enforced on the server for each attempt — this page " +
    "reads and writes those values, it does not evaluate them.";

  if (!workspaceId || state.kind === "loading") {
    return (
      <PageSection
        title={expansionCopy.text("Workspace governance policy")}
        description={description}
        data-workspace-governance-policy
        data-workspace-governance-policy-state="loading"
      >
        <Card>
          <p className="app-field-help">{expansionCopy.text("Loading workspace governance policy…")}</p>
        </Card>
      </PageSection>
    );
  }

  if (state.kind === "denied") {
    return (
      <PageSection
        title={expansionCopy.text("Workspace governance policy")}
        description={description}
        data-workspace-governance-policy
        data-workspace-governance-policy-state="denied"
      >
        <Card variant="status" tone="neutral">
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink-secondary)" }}>
            {expansionCopy.locale === "de" && state.message === "Could not read the workspace governance policy." ? "Die Governance-Richtlinie des Arbeitsbereichs konnte nicht geladen werden." : state.message}
          </p>
          <p style={{ marginTop: 6, fontSize: 12, color: "var(--silver-ink)" }}>{expansionCopy.text("Ask a workspace owner or admin for governance access.")}</p>
        </Card>
      </PageSection>
    );
  }

  if (state.kind === "error") {
    return (
      <PageSection
        title={expansionCopy.text("Workspace governance policy")}
        description={description}
        data-workspace-governance-policy
        data-workspace-governance-policy-state="error"
      >
        <Card variant="status" tone="risk">
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink-secondary)" }}>
            {expansionCopy.locale === "de" && state.message === "Could not read the workspace governance policy." ? "Die Governance-Richtlinie des Arbeitsbereichs konnte nicht geladen werden." : state.message}
          </p>
          <div style={{ marginTop: 10 }}>
            <Button
              variant="secondary"
              onClick={() => void load("reload")}
              data-workspace-governance-policy-retry
            >{expansionCopy.text("Try again")}</Button>
          </div>
        </Card>
      </PageSection>
    );
  }

  const policy = state.envelope.policy;
  const readBool = (key: BooleanFieldKey): boolean =>
    draft[key] !== undefined ? (draft[key] as boolean) : policy[key];
  const retentionValue =
    draft.defaultRetentionDays !== undefined
      ? draft.defaultRetentionDays
      : policy.defaultRetentionDays;
  const deletionMode =
    draft.evidenceDeletionMode !== undefined
      ? draft.evidenceDeletionMode
      : policy.evidenceDeletionMode;

  return (
    <PageSection
      title={expansionCopy.text("Workspace governance policy")}
      description={description}
      data-workspace-governance-policy
      data-workspace-governance-policy-state="ready"
      action={
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Button
            variant="secondary"
            onClick={reset}
            disabled={busy || !dirty}
            disabledReason={!dirty ? expansionCopy.text("There are no unsaved changes to discard.") : undefined}
            data-workspace-governance-policy-reset
          >{expansionCopy.text("Discard changes")}</Button>
          <Button
            variant="enterprise"
            onClick={() => void save()}
            loading={busy}
            disabled={busy || !dirty || !canManage}
            disabledReason={
              busy
                ? undefined
                : !canManage
                  ? GOVERNANCE_READ_ONLY_REASON
                  : !dirty
                    ? expansionCopy.text("There are no changes to save.")
                    : undefined
            }
            data-workspace-governance-policy-save
          >
            {busy ? expansionCopy.text("Saving…") : expansionCopy.text("Save governance policy")}
          </Button>
        </div>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <Card padding="compact">
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 16,
              alignItems: "baseline",
              fontSize: 12,
              color: "var(--silver-ink)",
            }}
          >
            <span data-workspace-governance-policy-version>{expansionCopy.text("Saved version ")}{state.envelope.version === 0 ? "—" : state.envelope.version}
            </span>
            <span data-workspace-governance-policy-source>
              {policy.source === "workspace_row"
                ? expansionCopy.text("This workspace has its own saved policy.")
                : expansionCopy.text("No policy has been saved yet — the values below are the platform defaults.")}
            </span>
            <span data-workspace-governance-policy-dirty={dirty ? "true" : "false"}>
              {dirty
                ? expansionCopy.text(`${changedFields.length} unsaved change${changedFields.length === 1 ? "" : "s"}`)
                : expansionCopy.text("No unsaved changes")}
            </span>
          </div>
        </Card>

        {conflict ? (
          <Card
            variant="status"
            tone="risk"
            data-workspace-governance-policy-conflict
          >
            <strong style={{ fontSize: 13, color: "var(--ink-primary)" }}>{expansionCopy.text("This policy was changed by someone else")}</strong>
            <p style={{ marginTop: 6, fontSize: 12, color: "var(--silver-ink)" }}>{expansionCopy.text("Nothing was saved. Another administrator updated this policy after you loaded it, so your change was refused rather than allowed to overwrite theirs. Load the latest values, then reapply your change.")}</p>
            <div style={{ marginTop: 10 }}>
              <Button
                variant="secondary"
                onClick={() => void load("reload")}
                disabled={busy}
                data-workspace-governance-policy-reload-latest
              >{expansionCopy.text("Reload latest policy")}</Button>
            </div>
          </Card>
        ) : null}

        {!canManage ? (
          <Card variant="status" tone="neutral">
            <p style={{ margin: 0, fontSize: 13, color: "var(--ink-secondary)" }}>{expansionCopy.text("You can view this policy but not change it. Saving is decided by the server on every attempt.")}</p>
          </Card>
        ) : null}

        <Card title={expansionCopy.text("Retention and deletion")} padding="compact">
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <label
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 4,
                fontSize: 12,
                color: "var(--ink-secondary)",
              }}
            >
              <span>{expansionCopy.text("Default retention (days)")}</span>
              <input
                type="number"
                min={0}
                max={36500}
                value={retentionValue ?? ""}
                placeholder={expansionCopy.text("No default")}
                disabled={busy || !canManage}
                title={!canManage ? GOVERNANCE_READ_ONLY_REASON : undefined}
                data-workspace-governance-policy-field="defaultRetentionDays"
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "") {
                    setDraft((p) => ({ ...p, defaultRetentionDays: null }));
                    return;
                  }
                  const n = Number(raw);
                  if (Number.isFinite(n) && n >= 0) {
                    setDraft((p) => ({
                      ...p,
                      defaultRetentionDays: Math.floor(n),
                    }));
                  }
                }}
                className="app-form-input"
                style={{ maxWidth: 160 }}
              />
              <span style={{ fontSize: 11, color: "var(--silver-ink)" }}>{expansionCopy.text("Saved value:")}{" "}
                {policy.defaultRetentionDays === null
                  ? expansionCopy.text("no default")
                  : expansionCopy.text(`${policy.defaultRetentionDays} days`)}{expansionCopy.text(". Applied when a record is created; an explicit longer retention already on a record is never shortened.")}</span>
            </label>

            <label
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 4,
                fontSize: 12,
                color: "var(--ink-secondary)",
              }}
            >
              <span>{expansionCopy.text("Record deletion")}</span>
              <AppListbox
                wrapValue
                value={deletionMode}
                options={DELETION_MODES.map((m) => ({ value: m.value, label: filterOptionLabel(m.label, expansionCopy.locale) }))}
                onChange={(next) =>
                  setDraft((p) => ({ ...p, evidenceDeletionMode: next as EvidenceDeletionMode }))
                }
                disabled={busy || !canManage}
                disabledReason={!canManage ? GOVERNANCE_READ_ONLY_REASON : undefined}
                style={{ maxWidth: 280 }}
                triggerProps={{ "data-workspace-governance-policy-field": "evidenceDeletionMode" }}
              />
              <span style={{ fontSize: 11, color: "var(--silver-ink)" }}>{expansionCopy.text("Saved value:")}{" "}
                {filterOptionLabel(DELETION_MODES.find((m) => m.value === policy.evidenceDeletionMode)
                  ?.label ?? policy.evidenceDeletionMode, expansionCopy.locale)}{expansionCopy.text(".")}{" "}
                {filterOptionLabel(DELETION_MODES.find((m) => m.value === deletionMode)?.hint ?? "", expansionCopy.locale)}
              </span>
            </label>
          </div>
        </Card>

        {BOOLEAN_GROUPS.map((group) => (
          <Card
            key={expansionCopy.text(group.title)}
            title={expansionCopy.text(group.title)}
            subtitle={expansionCopy.text(group.description)}
            padding="compact"
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {group.fields.map((f) => (
                <PolicyToggle
                  key={f.key}
                  fieldKey={f.key}
                  label={expansionCopy.text(f.label)}
                  hint={f.hint}
                  value={readBool(f.key)}
                  savedValue={policy[f.key]}
                  disabled={busy || !canManage}
                  disabledReason={!canManage ? GOVERNANCE_READ_ONLY_REASON : undefined}
                  onChange={(v) => setDraft((p) => ({ ...p, [f.key]: v }))}
                />
              ))}
            </div>
          </Card>
        ))}
      </div>

      <StepUpModal control={stepUp} />
    </PageSection>
  );
}

// ---------------------------------------------------------------------------
// PolicyToggle — one boolean field, always showing its SAVED value alongside
// the pending one so an operator can never mistake a draft for the truth.
// ---------------------------------------------------------------------------

/** PV-DIS-001 — who may change the policy, said where a field is locked. */
const GOVERNANCE_READ_ONLY_REASON =
  "Only workspace owners and administrators can change the governance policy.";

function PolicyToggle({
  fieldKey,
  label,
  hint,
  value,
  savedValue,
  disabled,
  disabledReason,
  onChange,
}: {
  fieldKey: string;
  label: string;
  hint: string;
  value: boolean;
  savedValue: boolean;
  disabled: boolean;
  /** Why the toggle is locked; shown as its title when disabled. */
  disabledReason?: string;
  onChange: (next: boolean) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const changed = value !== savedValue;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          fontSize: 13,
          color: "var(--ink-primary)",
        }}
      >
        <input
          type="checkbox"
          checked={value}
          disabled={disabled}
          title={disabled ? disabledReason : undefined}
          data-workspace-governance-policy-field={fieldKey}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{expansionCopy.text(label)}</span>
      </label>
      <span style={{ fontSize: 11, color: "var(--silver-ink)", paddingLeft: 24 }}>{expansionCopy.text("Saved: ")}{savedValue ? expansionCopy.text("on") : expansionCopy.text("off")}
        {changed ? expansionCopy.text(` · unsaved change to ${value ? "on" : "off"}`) : ""}
        {hint ? ` · ${expansionCopy.text(hint)}` : ""}
      </span>
    </div>
  );
}

export default WorkspaceGovernancePolicySection;
