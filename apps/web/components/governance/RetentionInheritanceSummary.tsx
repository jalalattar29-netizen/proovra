"use client";
import {useAdvancedCopy as useExpansionCopy} from "../../lib/advanced-copy/use-advanced-copy";

/**
 * Phase F — Retention inheritance summary.
 *
 * Surfaces the Phase B0 resolver verdict
 * (`resolveTeamRetentionPolicy`) so operators see exactly where their
 * retention rule comes from:
 *
 *   * `team_policy` — local workspace policy (operator has full control)
 *   * `org_policy_inherited` — coming down from the parent organization
 *     (operator may override, subject to immutable floor)
 *   * `none` — no policy set; default behavior applies
 *
 * Hard rules:
 *   * Renders the backend resolver verdict verbatim. Never invents
 *     inheritance.
 *   * Vocabulary stays operational. No "compliance", "regulatory",
 *     "legally required" — those are workspace-policy semantics that
 *     belong on a different surface.
 *   * Read-only.
 */

import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useState } from "react";

import { apiFetch } from "../../lib/api";

type ResolutionPayload =
  | {
      source: "team_policy";
      teamId: string;
      policyId: string;
      retentionDays: number | null;
      immutable: boolean;
      /** The organization's immutable template raised the workspace value. */
      mandatoryFloorApplied?: boolean;
    }
  | {
      source: "org_policy_inherited";
      teamId: string;
      organizationId: string;
      template: {
        retentionDays: number | null;
        immutable: boolean;
        description: string | null;
      };
    }
  | { source: "none"; teamId: string };

type Response = { resolution: ResolutionPayload };

export function RetentionInheritanceSummary({
  teamId,
}: {
  teamId: string | null;
}) {
  const expansionCopy = useExpansionCopy();
  const [data, setData] = useState<ResolutionPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!teamId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      // Phase O-blockers / D-1 — apiFetch already returns parsed JSON.
      const json = (await apiFetch(
        `/v1/governance/retention/inheritance?teamId=${encodeURIComponent(teamId)}`,
      )) as Response;
      setData(json.resolution);
    } catch (err) {
      const e = err as { message?: string };
      setError(toSafeUserError(e, { message: "Could not resolve retention inheritance." }).message);
    } finally {
      setLoading(false);
    }
  }, [teamId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!teamId) {
    return (
      <div data-retention-inheritance-empty="no-workspace" style={panelStyle}>
        <strong>{expansionCopy.text("Retention inheritance")}</strong>
        <p style={mutedStyle}>{expansionCopy.text("A workspace context is required.")}</p>
      </div>
    );
  }
  if (loading) {
    return (
      <div data-retention-inheritance-loading style={panelStyle}>{expansionCopy.text("Resolving retention inheritance…")}</div>
    );
  }
  if (error || !data) {
    return (
      <div data-retention-inheritance-error role="alert" style={panelStyle}>
        <strong>{expansionCopy.text("Retention inheritance unavailable")}</strong>
        <p style={mutedStyle}>{error ?? expansionCopy.text("Not available.")}</p>
      </div>
    );
  }

  return (
    <section
      data-retention-inheritance
      data-retention-source={data.source}
      style={panelStyle}
    >
      <strong style={{ fontSize: 14 }}>{expansionCopy.text("Retention inheritance")}</strong>

      {data.source === "team_policy" ? (
        <p style={{ marginTop: 6, fontSize: 13 }}>{expansionCopy.text("This workspace is governed by its ")}<strong>{expansionCopy.text("local team policy")}</strong>{expansionCopy.text(".")}{" "}
          {data.retentionDays != null
            ? expansionCopy.text(`Retention horizon: ${data.retentionDays} days.`)
            : expansionCopy.text("Retention horizon: indefinite.")}
          {data.mandatoryFloorApplied
            ? expansionCopy.text(" The organization's immutable retention template requires at least this much, so it applies instead of the workspace's shorter setting.")
            : ""}
          {data.immutable ? expansionCopy.text(" The policy is marked immutable.") : ""}
        </p>
      ) : null}

      {data.source === "org_policy_inherited" ? (
        <p style={{ marginTop: 6, fontSize: 13 }}>{expansionCopy.text("This workspace ")}<strong>{expansionCopy.text("inherits")}</strong>{expansionCopy.text(" the retention template published by the parent organization (")}<code>{data.organizationId.slice(0, 8)}{expansionCopy.text("…")}</code>{expansionCopy.text(").")}{" "}
          {data.template.retentionDays != null
            ? expansionCopy.text(`Inherited retention horizon: ${data.template.retentionDays} days.`)
            : expansionCopy.text("Inherited retention horizon: indefinite.")}
          {data.template.immutable
            ? expansionCopy.text(" The organization template is immutable — workspaces may not weaken it.")
            : ""}
        </p>
      ) : null}

      {data.source === "none" ? (
        <p style={{ marginTop: 6, fontSize: 13 }}>{expansionCopy.text("No retention policy applies. The default (indefinite retention) is in effect. Configure a workspace policy or have the parent organization publish a retention template to surface a deterministic horizon.")}</p>
      ) : null}
    </section>
  );
}

const panelStyle = {
  border: "1px solid #e2e8f0",
  borderRadius: 8,
  background: "#fff",
  padding: "0.75rem 1rem",
} as const;

const mutedStyle = {
  fontSize: 12,
  color: "#94a3b8",
  margin: "4px 0 0",
} as const;
