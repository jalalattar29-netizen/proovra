"use client";
import { filterOptionLabel } from "../../lib/filter-option-copy";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";

/**
 * PHASE 11 §6 — the REAL authorized workspace-admin audit surface.
 *
 * Consumes GET /v1/audit/tenant — the ONE canonical tenant-audit query/export
 * authority (authorize-before-query, DB-level workspace column filter,
 * deterministic UTC cursor pagination). This component renders the SERVER
 * projection verbatim:
 *
 *   - NO client-side tenant filtering (the rows arrive already scope-pinned);
 *   - filters (action/outcome/time) are sent to the server, never applied
 *     in memory;
 *   - Export uses the EXACT same endpoint + authorization with export=true —
 *     there is no second export policy;
 *   - a 403/404 renders one generic denial (no existence/scope leak).
 */

import { AppListbox } from "../app-primitives/AppListbox";
import { identifierLabel } from "@proovra/shared";
import { useCallback, useEffect, useMemo, useState } from "react";

import { apiFetch } from "../../lib/api";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";

type AuditRow = {
  eventId: string;
  occurredAtUtc: string;
  action: string;
  outcome: string | null;
  actorUserId: string | null;
  workspaceId: unknown;
  resourceType: string | null;
  resourceId: string | null;
};

type AuditPage = { items: AuditRow[]; nextCursorId: string | null };

type OutcomeFilter = "" | "success" | "denied" | "error";

/** PRO-T1C-04 — at most this many server pages (100 events each) per export. */
const AUDIT_EXPORT_MAX_PAGES = 200;

export function WorkspaceAuditTab({ teamId }: { teamId: string }) {
  const expansionCopy = useExpansionCopy();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<OutcomeFilter>("");
  const [action, setAction] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const query = useCallback(
    (cursor: string | null, forExport: boolean) => {
      const p = new URLSearchParams({ teamId });
      if (action.trim()) p.set("action", action.trim());
      if (outcome) p.set("outcome", outcome);
      if (cursor) p.set("cursorId", cursor);
      if (forExport) {
        p.set("export", "true");
        p.set("limit", "100");
      }
      return `/v1/audit/tenant?${p.toString()}`;
    },
    [teamId, action, outcome],
  );

  const load = useCallback(
    async (cursor: string | null) => {
      setLoading(true);
      setError(null);
      try {
        // The server authorizes (audit.read on the PROVEN workspace) BEFORE it
        // queries; rows are DB-filtered on the authoritative workspace column.
        const page = (await apiFetch(query(cursor, false))) as AuditPage;
        setRows((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursorId);
      } catch (err) {
        // Generic denial — never distinguishes "no such workspace" from
        // "not yours" from "no capability" (anti-enumeration preserved).
        setRows([]);
        setNextCursor(null);
        setError(toSafeUserError(err, { message: "Audit history is not available." }).message);
      } finally {
        setLoading(false);
      }
    },
    [query],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  const [exportNote, setExportNote] = useState<string | null>(null);
  const exportAudit = useCallback(async () => {
    setExportNote(null);
    try {
      // SAME endpoint, SAME authorization, SAME query — export=true only.
      // PRO-T1C-04 — every page, not the first one: the server pages
      // deterministically (cursor), so the export follows `nextCursorId` until
      // the history ends. Bounded; a failed page aborts the whole export (no
      // partial file is offered as the history).
      const items: AuditRow[] = [];
      let cursor: string | null = null;
      let pages = 0;
      let truncated = false;
      do {
        const page = (await apiFetch(query(cursor, true))) as AuditPage;
        items.push(...page.items);
        cursor = page.nextCursorId;
        pages += 1;
        if (cursor && pages >= AUDIT_EXPORT_MAX_PAGES) {
          truncated = true;
          break;
        }
      } while (cursor);
      const blob = new Blob([JSON.stringify(items, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = truncated
        ? `workspace-audit-${teamId}-newest-${items.length}.json`
        : `workspace-audit-${teamId}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setExportNote(
        truncated
          ? `Exported the newest ${items.length} events. Older events exist; narrow the filters to export them.`
          : `Exported ${items.length} event${items.length === 1 ? "" : "s"}.`,
      );
    } catch (err) {
      setError(toSafeUserError(err, { message: "Audit export is not available." }).message);
    }
  }, [query, teamId]);

  const hasRows = rows.length > 0;
  const emptyLabel = useMemo(
    () => (loading ? "Loading audit history…" : "No audit events for the current filters."),
    [loading],
  );

  return (
    <section data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="cc-section" data-tab-body="audit" data-workspace-audit>
      <header className="cc-section-header">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-title">{expansionCopy.text("Audit history")}</h2>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-section-sub">{expansionCopy.text("Every event is recorded against this workspace with a tamper-evident integrity chain. Filters run on the server.")}</p>
      </header>

      <div className="cc-toolbar" data-workspace-audit-filters>
        <input
          type="text"
          value={action}
          placeholder={expansionCopy.text("Filter by action (exact)")}
          aria-label={expansionCopy.text("Filter by action")}
          onChange={(e) => setAction(e.target.value)}
          className="cc-input"
        />
        <AppListbox
          value={outcome}
          options={[
            { value: "", label: filterOptionLabel("Any outcome", expansionCopy.locale) },
            { value: "success", label: filterOptionLabel("Success", expansionCopy.locale) },
            { value: "denied", label: filterOptionLabel("Denied", expansionCopy.locale) },
            { value: "error", label: filterOptionLabel("Error", expansionCopy.locale) },
          ]}
          onChange={(next) => setOutcome(next as OutcomeFilter)}
          ariaLabel={expansionCopy.text("Filter by outcome")} wrapValue={expansionCopy.locale === "de"}
        />
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          onClick={() => void exportAudit()}
          data-workspace-audit-export
          className="cc-button"
        >{expansionCopy.text("Export")}</button>
      </div>
      {expansionCopy.text(exportNote ? (
        <p role="status" className="cc-section-sub" data-workspace-audit-export-note>
          {exportNote}
        </p>
      ) : null)}

      {expansionCopy.text(error ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="status" data-workspace-audit-denied className="cc-empty">
          {expansionCopy.text(error)}
        </p>
      ) : !hasRows ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="cc-empty" aria-live="polite">
          {expansionCopy.text(emptyLabel)}
        </p>
      ) : (
        <table className="cc-table" data-workspace-audit-rows>
          <thead>
            <tr>
              <th scope="col">{expansionCopy.text("When (UTC)")}</th>
              <th scope="col">{expansionCopy.text("Action")}</th>
              <th scope="col">{expansionCopy.text("Outcome")}</th>
              <th scope="col">{expansionCopy.text("Resource")}</th>
            </tr>
          </thead>
          <tbody>
            {expansionCopy.text(rows.map((r) => (
              <tr key={r.eventId} data-audit-event-id={r.eventId}>
                <td>{r.occurredAtUtc}</td>
                <td>{expansionCopy.text(identifierLabel(r.action))}</td>
                <td data-audit-outcome={r.outcome ?? ""}>{expansionCopy.text(r.outcome ? identifierLabel(r.outcome) : "—")}</td>
                <td>
                  {expansionCopy.text(r.resourceType ? `${identifierLabel(r.resourceType)}:${r.resourceId ?? ""}` : "—")}
                </td>
              </tr>
            )))}
          </tbody>
        </table>
      ))}

      {expansionCopy.text(nextCursor ? (
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          onClick={() => void load(nextCursor)}
          disabled={loading}
          data-workspace-audit-more
          className="cc-button"
        >{expansionCopy.text("Load more")}</button>
      ) : null)}
    </section>
  );
}
