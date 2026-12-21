"use client";
import {useAdvancedCopy as useExpansionCopy} from "../../../../lib/advanced-copy/use-advanced-copy";

/**
 * Phase 32.8B — canonical policy administration surface.
 *
 * This page was formerly at `/reviewer-ops/policy`. Phase 32.8A
 * relocated it to `/governance/policy` because policy administration
 * belongs to the Governance domain (preservation / SLA / step-up
 * enforcement is governance, not queue triage).
 *
 * `/reviewer-ops/policy` now redirects here.
 *
 * Behavior, API contract, and step-up requirements are unchanged
 * from Phase 25.5 — only the URL changed.
 *
 * Gating is owned by the canonical `<PageRouteGate>`. Styling comes from
 * the shared design system — `PageShell`, `Card` and the app-* primitives.
 * The second `ui-tokens` palette this page used to import was deleted in
 * Phase 7 §B3.
 */

import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useState } from "react";

import { apiFetch } from "../../../../lib/api";
import { useActiveSpaceId } from "../../../../lib/platform-context";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { PageShell, PageHeader, PageSection } from "../../../../components/ui/PageShell";
import { Card } from "../../../../components/ui/Card";
import { Button } from "../../../../components/ui/Button";
import {
  StepUpModal,
  isStepUpCancelled,
  useStepUpAction,
} from "../../../../components/identity-security/StepUpModal";

// PHASE 12B CLUSTER 9 — the WorkspaceGovernancePolicy surface. A SEPARATE
// engine from the reviewer SLA policy this page already administers: different
// table, different endpoint, different write contract (optimistic
// concurrency + step-up). Mounted alongside, never merged — one Save button
// must never write two unrelated policy stores.
import { WorkspaceGovernancePolicySection } from "./_sections/WorkspaceGovernancePolicySection";

type Policy = {
  policy: {
    assignmentHours: number;
    firstReviewHours: number;
    completionHours: number;
    escalationHours: number;
    dueSoonHours: number;
  };
  sources: {
    template: Partial<Policy["policy"]>;
    workspace: Partial<Policy["policy"]>;
    env: Partial<Policy["policy"]>;
  };
};

type Flags = {
  requireStepUpForApprove: boolean;
  requireStepUpForReject: boolean;
  requireStepUpForEscalationResolve: boolean;
  requireStepUpForBulk: boolean;
  reviewerInactivityHours: number | null;
};

type ApiResponse = {
  policy: Policy;
  flags: Flags;
  /** The policy version a save sends back as expectedVersion (required since 2026-12-01). */
  version?: number;
};

// Phase 38.11 — wrap in canonical PageRouteGate.
export default function GovernancePolicyPage() {
  return (
    <PageRouteGate routeId="governance.policy">
      <GovernancePolicyPageInner />
    </PageRouteGate>
  );
}

function GovernancePolicyPageInner() {
  const expansionCopy = useExpansionCopy();
  // PageRouteGate guarantees an active ORGANIZATION space here.
  const teamId = useActiveSpaceId();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [flags, setFlags] = useState<Flags | null>(null);
  const [overrides, setOverrides] = useState<Partial<Policy["policy"]>>({});
  const [flagDraft, setFlagDraft] = useState<Partial<Flags>>({});
  const [version, setVersion] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!teamId) return;
    apiFetch(
      `/v1/reviewer-ops/sla-policy?teamId=${encodeURIComponent(teamId)}`,
      { method: "GET" },
    )
      .then((r: ApiResponse) => {
        setPolicy(r.policy);
        setFlags(r.flags);
        setVersion(typeof r.version === "number" ? r.version : null);
        setOverrides(r.policy.sources.workspace ?? {});
        setFlagDraft({});
        setError(null);
      })
      .catch((err: { message?: string }) =>
        setError(toSafeUserError(err, { message: "Could not load policy." }).message),
      );
  }, [teamId]);

  useEffect(() => {
    load();
  }, [load]);

  // Saving always asks for a fresh step-up; the page says so and now answers it.
  const stepUp = useStepUpAction({ teamId });

  const save = useCallback(async () => {
    if (!teamId) return;
    setBusy(true);
    setNotice(null);
    try {
      const cleanOverrides: Record<string, number> = {};
      for (const [k, v] of Object.entries(overrides)) {
        if (typeof v === "number" && Number.isFinite(v) && v > 0) {
          cleanOverrides[k] = Math.floor(v);
        }
      }
      const res = await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch("/v1/reviewer-ops/sla-policy", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(stepUpHeaders ?? {}) },
          body: JSON.stringify({
            teamId,
            // 2026-12-01 — the server requires the version this page read
            // (a save over a newer policy answers 409, never overwrites).
            expectedVersion: version ?? 0,
            overrides:
              Object.keys(cleanOverrides).length > 0 ? cleanOverrides : undefined,
            flags: Object.keys(flagDraft).length > 0 ? flagDraft : undefined,
          }),
        }),
      );
      setPolicy(res.policy);
      setFlags(res.flags);
      if (typeof res.version === "number") setVersion(res.version);
      setNotice("Policy saved.");
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      setError(
        toSafeUserError(err, { message: "Could not save policy." }).message,
      );
    } finally {
      setBusy(false);
    }
  }, [teamId, overrides, flagDraft, stepUp, version]);

  // PageRouteGate already guaranteed ALLOWED. If teamId is null the
  // envelope hasn't hydrated yet — render the bounded loading shell.
  if (!teamId) {
    return (
      <div data-governance-policy-loading style={{ padding: 24 }}>{expansionCopy.text("Loading organization workspace…")}</div>
    );
  }

  if (!policy || !flags) {
    return (
      <PageShell
        header={
          <PageHeader
            eyebrow={expansionCopy.text("Governance")}
            title={expansionCopy.text("Governance Policy")}
            subtitle={expansionCopy.text("Loading policy…")}
          />
        }
      >
        {error ? (
          <Card variant="status" tone="risk">{expansionCopy.text(error)}</Card>
        ) : (
          <p className="app-field-help">{expansionCopy.text("Loading policy…")}</p>
        )}
        {/*
          The workspace governance policy is a DIFFERENT engine from the SLA
          policy above. It stays administrable even when the SLA policy cannot
          be read — coupling them would let one engine's outage hide the
          other's controls.
        */}
        <WorkspaceGovernancePolicySection />
      </PageShell>
    );
  }

  const eff = policy.policy;
  const env = policy.sources.env;

  const introParagraph = (
    <span data-governance-policy-intro>{expansionCopy.text("This surface administers the workspace baseline SLA and step-up enforcement flags. Workflow templates can override the SLA per template; the values set here apply only when a template does not pin its own. Saving triggers a step-up challenge.")}</span>
  );

  return (
    <PageShell
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Governance")}
          title={expansionCopy.text("Governance Policy")}
          subtitle={introParagraph}
          primaryAction={
            <Button
              variant="enterprise"
              onClick={save}
              loading={busy}
              disabled={busy}
            >
              {busy ? expansionCopy.text("Saving…") : expansionCopy.text("Save policy")}
            </Button>
          }
          secondaryActions={
            <Button variant="secondary" onClick={load} disabled={busy}>{expansionCopy.text("Reload")}</Button>
          }
        />
      }
    >

      {error ? (
        <Card variant="status" tone="risk">
          {expansionCopy.text(error)}
        </Card>
      ) : null}
      {notice ? (
        <Card variant="status" tone="verified" role="status">
          {notice}
        </Card>
      ) : null}

      <PageSection
        title={expansionCopy.text("SLA overrides (hours)")}
        description={expansionCopy.text("Each field overrides the env default. Leave blank to inherit.")}
      >
        <Card>
        <div style={gridStyle}>
          <PolicyField
            label={expansionCopy.text("Assignment")}
            value={overrides.assignmentHours}
            effective={eff.assignmentHours}
            envValue={env.assignmentHours}
            onChange={(v) =>
              setOverrides((p) => ({ ...p, assignmentHours: v }))
            }
          />
          <PolicyField
            label={expansionCopy.text("First review")}
            value={overrides.firstReviewHours}
            effective={eff.firstReviewHours}
            envValue={env.firstReviewHours}
            onChange={(v) =>
              setOverrides((p) => ({ ...p, firstReviewHours: v }))
            }
          />
          <PolicyField
            label={expansionCopy.text("Completion")}
            value={overrides.completionHours}
            effective={eff.completionHours}
            envValue={env.completionHours}
            onChange={(v) =>
              setOverrides((p) => ({ ...p, completionHours: v }))
            }
          />
          <PolicyField
            label={expansionCopy.text("Escalation")}
            value={overrides.escalationHours}
            effective={eff.escalationHours}
            envValue={env.escalationHours}
            onChange={(v) =>
              setOverrides((p) => ({ ...p, escalationHours: v }))
            }
          />
          <PolicyField
            label={expansionCopy.text("Due-soon window")}
            value={overrides.dueSoonHours}
            effective={eff.dueSoonHours}
            envValue={env.dueSoonHours}
            onChange={(v) => setOverrides((p) => ({ ...p, dueSoonHours: v }))}
          />
        </div>
        </Card>
      </PageSection>

      <PageSection
        title={expansionCopy.text("Step-up enforcement")}
        description={expansionCopy.text("When enabled, the action requires a fresh step-up challenge (MFA / trusted device) before it succeeds.")}
      >
        <Card>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <FlagRow
            label={expansionCopy.text("Require step-up for approve")}
            value={
              flagDraft.requireStepUpForApprove ??
              flags.requireStepUpForApprove
            }
            onChange={(v) =>
              setFlagDraft((p) => ({ ...p, requireStepUpForApprove: v }))
            }
          />
          <FlagRow
            label={expansionCopy.text("Require step-up for reject")}
            value={
              flagDraft.requireStepUpForReject ?? flags.requireStepUpForReject
            }
            onChange={(v) =>
              setFlagDraft((p) => ({ ...p, requireStepUpForReject: v }))
            }
          />
          <FlagRow
            label={expansionCopy.text("Require step-up for escalation resolve / suppress")}
            value={
              flagDraft.requireStepUpForEscalationResolve ??
              flags.requireStepUpForEscalationResolve
            }
            onChange={(v) =>
              setFlagDraft((p) => ({
                ...p,
                requireStepUpForEscalationResolve: v,
              }))
            }
          />
          <FlagRow
            label={expansionCopy.text("Require step-up for bulk triage")}
            value={
              flagDraft.requireStepUpForBulk ?? flags.requireStepUpForBulk
            }
            onChange={(v) =>
              setFlagDraft((p) => ({ ...p, requireStepUpForBulk: v }))
            }
          />
        </div>
        </Card>
      </PageSection>

      <PageSection
        title={expansionCopy.text("Reviewer inactivity")}
        description={expansionCopy.text("When set, the reconcile job surfaces a reviewer-inactive reminder after the threshold elapses without a touch on the assignment. Leave blank to disable.")}
      >
        <Card>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input
            type="number"
            min={1}
            max={720}
            value={
              flagDraft.reviewerInactivityHours ??
              flags.reviewerInactivityHours ??
              ""
            }
            onChange={(e) => {
              const n = e.target.value === "" ? null : Number(e.target.value);
              setFlagDraft((p) => ({
                ...p,
                reviewerInactivityHours:
                  n === null || (Number.isFinite(n) && n > 0) ? n : undefined,
              }));
            }}
            className="app-form-input"
            style={{ width: 100 }}
            placeholder={expansionCopy.text("—")}
          />
          <span className="app-field-help">{expansionCopy.text("hours")}</span>
        </div>
        </Card>
      </PageSection>

      {/*
        PHASE 12B CLUSTER 9 — workspace governance policy (retention,
        deletion mode, approval / review / download gates). Its own fetch, its
        own dirty state and its own Save, because it writes a different store
        through a different contract (expectedVersion + step-up).
      */}
      <WorkspaceGovernancePolicySection />
      <StepUpModal control={stepUp} />
    </PageShell>
  );
}

function PolicyField({
  label,
  value,
  effective,
  envValue,
  onChange,
}: {
  label: string;
  value: number | undefined;
  effective: number;
  envValue: number | undefined;
  onChange: (v: number | undefined) => void;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div>
      <label
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 4,
          fontSize: 12,
          color: "var(--ink-secondary)",
        }}
      >
        <span>{label}</span>
        <input
          type="number"
          min={1}
          max={720}
          value={typeof value === "number" ? value : ""}
          placeholder={String(effective)}
          onChange={(e) => {
            if (e.target.value === "") return onChange(undefined);
            const n = Number(e.target.value);
            if (Number.isFinite(n) && n > 0) onChange(n);
          }}
          className="app-form-input"
        />
        <span className="app-field-help">{expansionCopy.text("Effective ")}{effective}{expansionCopy.text("h · env ")}{envValue ?? "—"}{expansionCopy.text("h")}</span>
      </label>
    </div>
  );
}

function FlagRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "4px 0",
        fontSize: 13,
      }}
    >
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

const gridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
  gap: 12,
  marginTop: 8,
};
