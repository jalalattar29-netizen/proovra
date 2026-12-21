"use client";
import {useClosureCopy} from "../../lib/closure-copy/use-closure-copy";
import { scrollRegionProps } from "../../lib/ui/scrollRegion";
import { identifierLabel } from "@proovra/shared";
import { formatUserDateTime } from "../../lib/date";

/**
 * Phase A1 (UI) — Runtime AI capability disclosure table.
 *
 * Renders the backend-computed capability statuses (GET /v1/workspaces/ai-policy
 * → capabilities[]). Status is NEVER inferred client-side; a stub is shown as a
 * stub, previews as previews. No secrets, no prompts.
 */
import { useEffect, useState } from "react";

import { apiFetch } from "../../lib/api";
import { useActiveWorkspaceId } from "../../lib/platform-context";

type Capability = {
  capability: string;
  provider: string;
  purpose: string;
  dataCategory: string;
  rawContent: boolean;
  defaultState: string;
  workspaceOptInRequired: boolean;
  workspacePolicyState: string;
  operationalStatus: string;
  region: string;
  transferMechanism: string;
  trainingMode: string;
  retentionMode: string;
  lastVerifiedAtUtc: string | null;
  note: string;
};

const STATUS_STYLE: Record<string, string> = {
  AVAILABLE: "app-chip--ok",
  ENABLED_FOR_THIS_WORKSPACE: "app-chip--ok",
  CONFIGURED: "",
  DISABLED_BY_WORKSPACE_POLICY: "app-chip--warn",
  DISABLED_BY_PLATFORM_CONFIGURATION: "app-chip--warn",
  NOT_CONFIGURED: "",
  PREVIEW: "app-chip--warn",
  PLANNED: "",
  STUB_NOT_OPERATIONAL: "app-chip--warn",
  RETIRED: "",
};

function statusLabel(s: string): string {
  return s.replaceAll("_", " ").toLowerCase();
}

export function AiCapabilityStatusTable() {
  const closureCopy = useClosureCopy();
  const teamId = useActiveWorkspaceId();
  const [caps, setCaps] = useState<Capability[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    /*
     * CLEAR FIRST, THEN LOAD.
     *
     * The cancel flag stopped a stale RESPONSE from being committed, but the
     * previously rendered rows were left on screen while the new workspace's
     * request was in flight — so switching workspace showed one workspace's
     * name in the header above another workspace's live AI status, with
     * nothing to say it was out of date. On a disclosure surface that is the
     * worst kind of stale: every column reads as a statement about the
     * workspace you are looking at.
     */
    setCaps(null);
    setError(null);
    if (!teamId) return;
    (async () => {
      try {
        const res = (await apiFetch(`/v1/workspaces/ai-policy?teamId=${teamId}`)) as { capabilities?: Capability[] };
        if (!cancelled) setCaps(res.capabilities ?? []);
      } catch (err) {
        if (cancelled) return;
        /*
         * A REFUSAL IS NOT AN OUTAGE.
         *
         * A member without the AI-policy read capability gets 403 here, and
         * every one of them was told "unavailable right now" — which reads as
         * a fault on our side and invites them to wait for something that is
         * never going to appear. The disclosure articles below are unaffected
         * and still render; only the live per-capability table is withheld.
         */
        const status = (err as { statusCode?: number } | null)?.statusCode;
        setError(
          status === 403 || status === 401
            ? "Live capability status isn't shown for your role in this workspace. The disclosures below still apply."
            : "Live capability status is unavailable right now.",
        );
      }
    })();
    return () => { cancelled = true; };
  }, [teamId]);

  if (!teamId) return null;

  return (
    <section data-closure-ui={closureCopy.locale} className="app-panel app-panel__body" style={{ marginBottom: 16 }} aria-label={closureCopy.text("Live AI capability status")}>
      <h3 style={{ marginTop: 0 }}>{closureCopy.text("Live AI capability status (this workspace)")}</h3>
      <p style={{ fontSize: 13, opacity: 0.75, marginTop: 4 }}>{closureCopy.text("Computed from the actual platform configuration and this workspace's AI policy — never inferred from the existence of code or a provider key. Stubs and previews are labelled as such.")}</p>
      {error ? <div className="app-alert">{closureCopy.text(error)}</div> : null}
      {!caps && !error ? <p style={{ opacity: 0.6 }}>{closureCopy.text("Loading live status…")}</p> : null}
      {caps ? (
        // Compact live-status widget — a justified direct-table variant
        // (app-panel app-panel__body + chips). Shares only the canonical polished
        // scrollbar (.legal-scroll); keeps its own compact chrome.
        // AUD-0061 — scrolls sideways at phone width; focusable + named so a keyboard can scroll it (lib/ui/scrollRegion).
        <div
          className="legal-scroll"
          style={{ overflowX: "auto" }}
          {...scrollRegionProps("AI capability status")}
        >
          <table style={{ width: "100%", minWidth: 860, fontSize: 13, borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left", opacity: 0.7 }}>
                <th style={{ padding: "6px 8px" }}>{closureCopy.text("Capability")}</th>
                <th style={{ padding: "6px 8px" }}>{closureCopy.text("Provider")}</th>
                <th style={{ padding: "6px 8px" }}>{closureCopy.text("Data")}</th>
                <th style={{ padding: "6px 8px" }}>{closureCopy.text("Default")}</th>
                <th style={{ padding: "6px 8px" }}>{closureCopy.text("Opt-in")}</th>
                <th style={{ padding: "6px 8px" }}>{closureCopy.text("Status")}</th>
                <th style={{ padding: "6px 8px" }}>{closureCopy.text("Training / retention")}</th>
              </tr>
            </thead>
            <tbody>
              {caps.map((c) => (
                <tr key={c.capability} style={{ borderTop: "1px solid var(--app-border,#eee)" }}>
                  <td style={{ padding: "6px 8px" }}>
                    <div>{closureCopy.text(identifierLabel(c.capability))}</div>
                    <div style={{ fontSize: 11, opacity: 0.6 }}>{c.purpose}</div>
                  </td>
                  <td style={{ padding: "6px 8px" }}>
                    <div>{closureCopy.text(identifierLabel(c.provider))}</div>
                    <div style={{ fontSize: 11, opacity: 0.6 }}>{c.region}{closureCopy.text(" · ")}{c.transferMechanism}</div>
                  </td>
                  <td style={{ padding: "6px 8px" }}>
                    <span className={`app-chip ${c.rawContent ? "app-chip--warn" : ""}`}>
                      {c.dataCategory.replaceAll("_", " ").toLowerCase()}
                    </span>
                  </td>
                  <td style={{ padding: "6px 8px" }}>{c.defaultState}</td>
                  <td style={{ padding: "6px 8px" }}>{c.workspaceOptInRequired ? closureCopy.text("required") : "—"}</td>
                  <td style={{ padding: "6px 8px" }}>
                    <span className={`app-chip ${STATUS_STYLE[c.operationalStatus] ?? ""}`}>
                      {closureCopy.text(statusLabel(c.operationalStatus))}
                    </span>
                  </td>
                  <td style={{ padding: "6px 8px", fontSize: 12, opacity: 0.8 }}>
                    <div>{c.trainingMode}</div>
                    <div style={{ opacity: 0.7 }}>{c.retentionMode}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {caps && caps.length > 0 ? (
        <p style={{ fontSize: 11, opacity: 0.6, marginTop: 8 }}>
          {caps[0]!.lastVerifiedAtUtc
            ? closureCopy.text(`Provider terms last confirmed ${formatUserDateTime(caps[0]!.lastVerifiedAtUtc)}`)
            : closureCopy.text("Provider terms not yet confirmed")}{" "}{closureCopy.text("· statuses refresh on load.")}</p>
      ) : null}
    </section>
  );
}
