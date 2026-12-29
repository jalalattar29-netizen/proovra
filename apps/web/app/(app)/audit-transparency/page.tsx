"use client";
import { catalogOptionLabel } from "../../../lib/catalog-option-copy";
import { filterOptionLabel } from "../../../lib/filter-option-copy";
import {useClosureCopy} from "../../../lib/closure-copy/use-closure-copy";

/**
 * PROOVRA Phase 3B — Audit & Transparency Center.
 *
 * Bounded federated timeline across every audit-producing surface
 * (provider usage, corrections, redaction activity, policy audit,
 * video timeline, portal access). Operators + auditors filter by
 * bounded category + period.
 *
 * Phase 7C — VISUAL redesign only. Composes the shared PageShell /
 * PageHeader + FilterBar foundation. The federated timeline keeps its
 * bespoke <table> because each row carries the load-bearing
 * data-audit-transparency-row / -category-row contract attributes that
 * the DataTable primitive cannot express; it is restyled with design
 * tokens (tokenised surface, sticky header, hairline rows). Every
 * data-audit-transparency-* attribute and the bounded category
 * vocabulary are preserved verbatim.
 *
 * Hard rules:
 *   * NEVER PII. Bounded category vocabulary.
 *   * Reads through `/v1/audit-transparency`.
 *   * Capped at 500 rows per request.
 */

import { useCallback, useEffect, useState } from "react";

import {
  AUDIT_TRANSPARENCY_CATEGORIES,
  identifierLabel,
  type AuditTransparencyCategory,
  type AuditTransparencyEntry,
} from "@proovra/shared";

import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
import { apiFetch } from "../../../lib/api";
import { formatUtcAuditDateTime } from "../../../lib/date";
import {
  PageShell,
  PageHeader,
  PageSection,
  FilterBar,
} from "../../../components/ui";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";

export default function AuditTransparencyCenterPage() {
  return (
    <PageRouteGate routeId="workspace.audit_transparency">
      <AuditTransparencyShell />
    </PageRouteGate>
  );
}

function AuditTransparencyShell() {
  const closureCopy = useClosureCopy();
  const [entries, setEntries] = useState<AuditTransparencyEntry[]>([]);
  const [category, setCategory] = useState<
    AuditTransparencyCategory | "ALL"
  >("ALL");
  const [busy, setBusy] = useState(false);
  // PRO-G2-14 — a refused or failed read is not "no activity": keep the
  // outcome and say which it was.
  const [failure, setFailure] = useState<"denied" | "plan" | "failed" | null>(null);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const url =
        category === "ALL"
          ? "/v1/audit-transparency?limit=200"
          : `/v1/audit-transparency?category=${category}&limit=200`;
      const res = await apiFetch(url, { method: "GET" });
      setEntries((res?.entries ?? []) as AuditTransparencyEntry[]);
      setFailure(null);
    } catch (err) {
      setEntries([]);
      const e = err as { statusCode?: number; code?: string } | null;
      setFailure(
        e?.code === "ENTITLEMENT_REQUIRED"
          ? "plan"
          : e?.statusCode === 401 || e?.statusCode === 403 || e?.statusCode === 404
            ? "denied"
            : "failed",
      );
    } finally {
      setBusy(false);
    }
  }, [category]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <PageShell
      header={
        <PageHeader
          eyebrow={closureCopy.text("Compliance")}
          title={closureCopy.text("Audit & Transparency Center")}
          subtitle={closureCopy.text("One audit timeline across PROOVRA's activity records. It shows counts and references, never personal data.")}
        />
      }
    >
      <div data-audit-transparency-center>
        <PageSection>
          <FilterBar
            data-audit-transparency-filter-bar
            actions={
              <Button
                variant="secondary"
                data-audit-transparency-refresh
                onClick={() => void refresh()}
                loading={busy}
                disabled={busy}
              >
                {busy ? closureCopy.text("Loading…") : closureCopy.text("Refresh")}
              </Button>
            }
          >
            <FilterBar.Select
              label={closureCopy.text("Category")}
              showLabel
              data-audit-transparency-category
              value={category}
              onChange={(v) =>
                setCategory(v as AuditTransparencyCategory | "ALL")
              }
              options={[
                { value: "ALL", label: filterOptionLabel("All", closureCopy.locale) },
                ...AUDIT_TRANSPARENCY_CATEGORIES.map((c) => ({
                  value: c,
                  label: catalogOptionLabel(c, closureCopy.locale, identifierLabel(c)),
                })),
              ]}
            />
          </FilterBar>
        </PageSection>

        <PageSection>
          <div
            data-audit-transparency-table-wrap
            style={{
              background: "var(--surface-card, #ffffff)",
              border: "1px solid var(--border-default, rgba(15,23,42,0.09))",
              borderRadius: "var(--radius-card, 14px)",
              overflowX: "auto",
            }}
          >
            <table
              data-audit-transparency-table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: 12.5,
                color: "var(--ink-primary, #0f172a)",
              }}
            >
              <thead>
                <tr>
                  <th style={th}>{closureCopy.text("When")}</th>
                  <th style={th}>{closureCopy.text("Category")}</th>
                  <th style={th}>{closureCopy.text("Code")}</th>
                  <th style={th}>{closureCopy.text("Label")}</th>
                  <th style={th}>{closureCopy.text("Failure reason")}</th>
                  <th style={th}>{closureCopy.text("Source")}</th>
                  <th style={th}>{closureCopy.text("Actor")}</th>
                </tr>
              </thead>
              <tbody>
                {failure ? (
                  <tr>
                    <td colSpan={7} style={{ padding: 0 }} role="alert" data-audit-transparency-failure={failure}>
                      <EmptyState
                        compact
                        title={
                          failure === "plan"
                            ? closureCopy.text("This workspace's plan does not include the audit timeline.")
                            : failure === "denied"
                              ? closureCopy.text("You do not have access to this audit timeline.")
                              : closureCopy.text("The audit timeline could not be loaded.")
                        }
                        purpose={
                          failure === "failed"
                            ? "This is not the same as no activity. Use Refresh to try again."
                            : "Ask a workspace owner if you need it."
                        }
                      />
                    </td>
                  </tr>
                ) : entries.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ padding: 0 }}>
                      <EmptyState
                        compact
                        title={closureCopy.text("No activity in the selected window.")}
                        purpose="Audit entries across the selected category appear here as bounded, PII-free records."
                      />
                    </td>
                  </tr>
                ) : (
                  entries.map((e, idx) => {
                    const failureReason =
                      (e.payload as Record<string, unknown> | null)
                        ?.failureReason ??
                      (e.payload as Record<string, unknown> | null)?.reason ??
                      null;
                    return (
                      <tr data-closure-ui={closureCopy.locale}
                        key={`${e.occurredAtUtc}:${e.code}:${idx}`}
                        data-audit-transparency-row={e.code}
                        data-audit-transparency-category-row={e.category}
                      >
                        <td style={td}>
                          {formatUtcAuditDateTime(e.occurredAtUtc)}
                        </td>
                        <td style={td}>{catalogOptionLabel(e.category, closureCopy.locale, closureCopy.text(identifierLabel(e.category)))}</td>
                        <td style={td}>
                          {closureCopy.text(identifierLabel(e.code))}
                        </td>
                        <td style={td}>{e.label}</td>
                        <td
                          style={td}
                          data-audit-transparency-failure-reason={String(
                            failureReason ?? "",
                          )}
                        >
                          {failureReason ? (
                            <span style={{ color: "var(--status-risk-fg, #b91c1c)" }}>
                              {identifierLabel(String(failureReason).replace(/:/g, " ")).slice(0, 60)}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td style={td}>
                          {closureCopy.text(identifierLabel(e.sourceService))}
                        </td>
                        <td style={td}>
                          {e.actorUserId ? (
                            <code style={codeStyle}>
                              {e.actorUserId.slice(0, 8)}{closureCopy.text("…")}</code>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </PageSection>
      </div>
    </PageShell>
  );
}

const codeStyle: React.CSSProperties = {
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: 12,
};

const th: React.CSSProperties = {
  position: "sticky",
  top: 0,
  zIndex: 1,
  textAlign: "left",
  padding: "10px 14px",
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "var(--ink-muted, #94a3b8)",
  background: "var(--surface-header, #f8fafc)",
  borderBottom: "1px solid var(--border-default, rgba(15,23,42,0.09))",
  whiteSpace: "nowrap",
};

const td: React.CSSProperties = {
  padding: "10px 14px",
  borderBottom: "1px solid var(--border-subtle, rgba(15,23,42,0.06))",
  verticalAlign: "middle",
};
