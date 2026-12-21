"use client";
import { useAssuranceCopy as useExpansionCopy } from "../../../../lib/assurance-copy/use-assurance-copy";

/**
 * Subprocessor registry surface — 2026-07-18 canonical redesign.
 *
 * The authenticated registry now renders inside the ONE canonical
 * legal-document shell (same hero family, page background, reading
 * width, table typography as the public /legal/[slug] pages). The
 * legacy inline admin header/table styles are deleted. Behavior
 * (refresh, canonical re-seed, degraded/error states, data-* markers)
 * is unchanged.
 */

import { scrollRegionProps } from "../../../../lib/ui/scrollRegion";
import { Fragment, useCallback, useEffect, useState } from "react";

import { identifierLabel, mapTeamRoleToCanonical, roleHasPermission, type SubprocessorProjection } from "@proovra/shared";
import { useOptionalPlatformContext } from "../../../../lib/platform-context/PlatformContextProvider";
import { actorRoleIn } from "../../../../lib/platform-context/actorRole";

import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { apiFetch } from "../../../../lib/api";
import { formatUserDate } from "../../../../lib/date";
import { LegalDocumentShell } from "../../../../components/legal/LegalDocumentShell";
import { Button } from "../../../../components/ui/Button";
import { SubprocessorVersionHistory } from "../_version-history";

export default function SubprocessorsPage() {
  return (
    <PageRouteGate routeId="workspace.trust_center">
      <Shell />
    </PageRouteGate>
  );
}

function Shell() {
  const expansionCopy = useExpansionCopy();
  const [rows, setRows] = useState<ReadonlyArray<SubprocessorProjection>>([]);
  const [reason, setReason] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Until the first read settles, an empty table is not a fact about the registry.
  const [loaded, setLoaded] = useState(false);
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  /*
   * B7B-F08 (Free-user audit 0ea0) — "Re-seed defaults" rewrites every
   * canonical row, and the API gates it on trust.subprocessor.manage, which
   * only a workspace OWNER holds (F-21). It is offered on that same rule, read
   * from the role the envelope states for the active workspace.
   */
  const ctx = useOptionalPlatformContext();
  const activeId = ctx?.activeWorkspaceId ?? null;
  const activeRole = actorRoleIn(ctx?.envelope, activeId);
  const canSeed =
    activeRole !== null && roleHasPermission(mapTeamRoleToCanonical(activeRole), "trust.subprocessor.manage" as never);

  function degradedMessage(code: string) {
    switch (code) {
      case "SCHEMA_NOT_READY":
        return "The Subprocessor Registry is temporarily degraded because the required backend schema is not ready yet.";
      case "DB_UNAVAILABLE":
        return "The Subprocessor Registry is temporarily degraded because the database is unavailable.";
      case "SUBPROCESSOR_AUTO_SEED_FAILED":
        return "The Subprocessor Registry is temporarily degraded because the canonical vendor seed could not be prepared.";
      case "SUBPROCESSOR_READ_FAILED":
      default:
        return "The Subprocessor Registry is temporarily degraded because subprocessors could not be loaded safely.";
    }
  }

  const refresh = useCallback(async () => {
    setBusy(true);
    setFailed(null);
    try {
      const res = await apiFetch("/v1/trust/subprocessors", { method: "GET" });
      if ((res as { degraded?: boolean } | null)?.degraded) {
        setRows([]);
        setReason(
          String(
            (res as { reason?: string | null } | null)?.reason ??
              "SUBPROCESSOR_READ_FAILED",
          ),
        );
        return;
      }
      setReason(null);
      setRows((res?.subprocessors ?? []) as ReadonlyArray<SubprocessorProjection>);
    } catch {
      setRows([]);
      setReason(null);
      setFailed("Subprocessors could not be loaded. Press Refresh to try again.");
    } finally {
      setLoaded(true);
      setBusy(false);
    }
  }, []);

  const seedDefaults = useCallback(async () => {
    setBusy(true);
    setFailed(null);
    try {
      await apiFetch("/v1/trust/subprocessors/seed", { method: "POST" });
      await refresh();
    } catch (err) {
      const status = (err as { statusCode?: number } | null)?.statusCode;
      setFailed(
        status === 403
          ? "Only the workspace owner can re-seed the subprocessor defaults."
          : "The canonical subprocessor seed could not be applied.",
      );
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const buttonClasses =
    "rounded-lg border px-3 py-1.5 text-[12px] font-semibold disabled:opacity-60";

  return (
    <div data-assurance-ui={expansionCopy.locale === "de" ? "de" : undefined} data-subprocessors-page>
      <LegalDocumentShell
        label={expansionCopy.text("Trust documentation")}
        title={expansionCopy.text("Subprocessor Registry")}
        summary="Authoritative list of vendors that may process customer data. Every entry is versioned; every change writes an audit row."
        scope="ACCOUNT"
        backHref="/trust-center"
        backLabel="Back to Trust Center"
        relatedLinks={[
          { label: "Subprocessors (full document)", href: "/settings/legal/subprocessors" },
          { label: "Data Processing Agreement", href: "/settings/legal/dpa" },
          { label: "Data Retention Policy", href: "/settings/legal/data-retention" },
        ]}
      >
        <div className="mb-6 flex flex-wrap gap-2">
          <button
            type="button"
            data-subprocessors-refresh
            onClick={() => void refresh()}
            disabled={busy}
            className={`${buttonClasses} border-[var(--btn-primary-border)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-color)] hover:opacity-90`}
          >
            {expansionCopy.text(busy ? "Loading…" : "Refresh")}
          </button>
          {expansionCopy.text(canSeed ? (
          <button
            type="button"
            data-subprocessors-seed
            onClick={() => void seedDefaults()}
            disabled={busy}
            className={`${buttonClasses} border-[#DDE6F2] bg-white text-[#0F172A] hover:border-[#94A3B8]`}
          >{expansionCopy.text("Re-seed defaults")}</button>
          ) : null)}
        </div>

        {expansionCopy.text(reason ? (
          <div
            data-subprocessors-phase="degraded"
            data-subprocessors-reason={reason}
            className="mb-4 grid gap-1.5 rounded-lg border border-[rgba(148,163,184,0.28)] bg-[rgba(148,163,184,0.10)] px-4 py-3 text-[0.9rem] text-[#334155]"
          >
            <div>{expansionCopy.text(degradedMessage(reason))}</div>
            <div>{expansionCopy.text("Reason: ")}<code data-identifier>{reason}</code>
            </div>
          </div>
        ) : null)}
        {expansionCopy.text(failed ? (
          <div
            data-subprocessors-phase="error"
            role="alert"
            className="mb-4 rounded-lg border border-[rgba(185,28,28,0.20)] bg-[rgba(185,28,28,0.06)] px-4 py-3 text-[0.9rem] text-[#7f1d1d]"
          >
            {failed}
          </div>
        ) : null)}

        {/* Aligned onto the canonical legal-table system (2026-07-20):
            same scroll region, card chrome, min-column widths, edge
            padding, and wide-table breakout as every markdown table —
            without routing this live data through markdown. Cell
            typography still comes from the shell's article chain. */}
        <div className="legal-table-wrapper" {...scrollRegionProps("Subprocessors")}>
          <table data-subprocessors-table className="legal-table">
            <thead>
              <tr>
                <th>{expansionCopy.text("Name")}</th>
                <th>{expansionCopy.text("Vendor")}</th>
                <th>{expansionCopy.text("Purpose")}</th>
                <th>{expansionCopy.text("Region")}</th>
                <th>{expansionCopy.text("Data categories")}</th>
                <th>{expansionCopy.text("State")}</th>
                <th>{expansionCopy.text("Version")}</th>
                <th>{expansionCopy.text("Effective")}</th>
                <th>{expansionCopy.text("Docs")}</th>
              </tr>
            </thead>
            <tbody>
              {!loaded ? (
                <tr>
                  <td colSpan={9} role="status">{expansionCopy.text("Loading subprocessors…")}</td>
                </tr>
              ) : rows.length === 0 && !reason && !failed ? (
                <tr>
                  <td colSpan={9}>{expansionCopy.text("No subprocessors registered.")}</td>
                </tr>
              ) : (
                rows.map((r) => (
                  <Fragment key={r.id}>
                  <tr
                    data-subprocessor-row={r.slug}
                    data-subprocessor-state={r.state}
                  >
                    <td>
                      <strong>{r.name}</strong>
                    </td>
                    <td>{r.vendor}</td>
                    <td>{r.purpose}</td>
                    <td>{r.region}</td>
                    <td>
                      {expansionCopy.text(r.dataCategories.map((c) => (
                        <code key={c} className="mb-1 mr-1 inline-block">
                          {expansionCopy.text(identifierLabel(c))}
                        </code>
                      )))}
                    </td>
                    <td>{expansionCopy.text(identifierLabel(r.state))}</td>
                    <td>{expansionCopy.text("v")}{r.version}{expansionCopy.text(" ")}
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-expanded={historyFor === r.id}
                        aria-controls={`subprocessor-history-${r.id}`}
                        aria-label={expansionCopy.text(`Change history for ${r.name}`)}
                        onClick={() => setHistoryFor(historyFor === r.id ? null : r.id)}
                      >
                        {expansionCopy.text(historyFor === r.id ? "Hide history" : "History")}
                      </Button>
                    </td>
                    <td>{expansionCopy.text(formatUserDate(r.effectiveAtUtc))}</td>
                    <td>
                      {expansionCopy.text(r.documentationUrl ? (
                        <a
                          href={r.documentationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="legal-link"
                        >{expansionCopy.text("Vendor documentation")}</a>
                      ) : (
                        "—"
                      ))}
                    </td>
                  </tr>
                  {historyFor === r.id ? (
                    <tr>
                      <td colSpan={9}>
                        <SubprocessorVersionHistory
                          subprocessorId={r.id}
                          name={r.name}
                          panelId={`subprocessor-history-${r.id}`}
                          open
                        />
                      </td>
                    </tr>
                  ) : null}
                  </Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </LegalDocumentShell>
    </div>
  );
}
