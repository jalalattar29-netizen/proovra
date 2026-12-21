"use client";
import {useAdvancedCopy as useExpansionCopy} from "../../../lib/advanced-copy/use-advanced-copy";

/**
 * PROOVRA Phase 3B Enterprise Closure — Budget Center.
 *
 * Per-scope spend dashboard + breach timeline. Honest per-budget
 * remaining + projected spend + threshold status. Bounded ids only —
 * NEVER PII.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import {
  EXECUTIVE_METRICS_RANGES,
  identifierLabel,
  type BudgetBreachProjection,
  type BudgetBreachRow,
  type BudgetSpendProjection,
  type BudgetSpendRow,
  type ExecutiveMetricsRange,
} from "@proovra/shared";

import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
import { apiFetch } from "../../../lib/api";
import { formatUserDateTime } from "../../../lib/date";
import { intelligenceProviderLabel } from "../../../lib/labels/workspaceOpsLabels";

export default function BudgetCenterPage() {
  return (
    <PageRouteGate routeId="workspace.budget_center">
      <Shell />
    </PageRouteGate>
  );
}

function Shell() {
  const expansionCopy = useExpansionCopy();
  const [spend, setSpend] = useState<BudgetSpendProjection | null>(null);
  const [breaches, setBreaches] = useState<BudgetBreachProjection | null>(null);
  const [range, setRange] = useState<ExecutiveMetricsRange>("30d");
  const [busy, setBusy] = useState(false);
  // PRO-BL2-05 — a failed read is a failure, never "No active budgets" / "No
  // breaches in window". Each read keeps its own outcome (one failing call no
  // longer blanks the other) and a slower earlier response cannot overwrite a
  // newer range's.
  const [spendFailure, setSpendFailure] = useState<LoadFailure | null>(null);
  const [breachFailure, setBreachFailure] = useState<LoadFailure | null>(null);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++generation.current;
    setBusy(true);
    const [s, b] = await Promise.allSettled([
      apiFetch("/v1/intelligence/budgets/spend", { method: "GET" }),
      apiFetch(`/v1/intelligence/budgets/breaches?range=${range}`, {
        method: "GET",
      }),
    ]);
    if (mine !== generation.current) return;
    if (s.status === "fulfilled") {
      setSpend((s.value?.projection ?? null) as BudgetSpendProjection | null);
      setSpendFailure(null);
    } else {
      setSpend(null);
      setSpendFailure(loadFailureOf(s.reason));
    }
    if (b.status === "fulfilled") {
      setBreaches((b.value?.projection ?? null) as BudgetBreachProjection | null);
      setBreachFailure(null);
    } else {
      setBreaches(null);
      setBreachFailure(loadFailureOf(b.reason));
    }
    setBusy(false);
  }, [range]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div
      data-budget-center
      style={{
        padding: 20,
        maxWidth: 1320,
        margin: "0 auto",
        color: "#0f172a",
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      <header style={{ marginBottom: 14 }}>
        <h1 style={{ fontSize: 22, marginTop: 0 }}>{expansionCopy.text("Budget Center")}</h1>
        <p style={{ color: "#475569", fontSize: 13, marginTop: 0 }}>{expansionCopy.text("Per-scope spend, remaining budget, projected burn, breach timeline. Hard-limit BLOCK decisions are enforced — no override without explicit operator action.")}</p>
      </header>

      <div
        data-budget-center-range-bar
        style={{
          display: "flex",
          gap: 8,
          alignItems: "center",
          marginBottom: 14,
          padding: 8,
          background: "#fff",
          border: "1px solid rgba(15, 23, 42, 0.08)",
          borderRadius: 8,
        }}
      >
        <span style={{ fontSize: 11, color: "#475569" }}>{expansionCopy.text("Breach range")}</span>
        {EXECUTIVE_METRICS_RANGES.map((r) => (
          <button
            type="button"
            key={r}
            data-budget-center-range={r}
            data-active={r === range ? "true" : "false"}
            onClick={() => setRange(r)}
            style={{
              padding: "4px 10px",
              borderRadius: 6,
              border:
                r === range
                  ? "1px solid #0f172a"
                  : "1px solid rgba(15, 23, 42, 0.18)",
              background: r === range ? "#0f172a" : "#fff",
              color: r === range ? "#fafafa" : "#0f172a",
              fontWeight: 600,
              fontSize: 11,
              cursor: "pointer",
            }}
          >
            {r}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          data-budget-center-refresh
          disabled={busy}
          onClick={() => void refresh()}
          style={primaryButton}
        >
          {busy ? expansionCopy.text("Loading…") : expansionCopy.text("Refresh")}
        </button>
      </div>

      <section data-budget-center-spend style={section}>
        <h2 style={{ fontSize: 14, marginTop: 0 }}>{expansionCopy.text("Per-scope spend")}</h2>
        {spendFailure ? (
          <LoadFailureLine failure={spendFailure} what="budgets" onRetry={() => void refresh()} busy={busy} />
        ) : (
          <SpendTable rows={spend?.rows ?? []} />
        )}
      </section>

      <section data-budget-center-breaches style={section}>
        <h2 style={{ fontSize: 14, marginTop: 0 }}>
          {breachFailure ? (
            expansionCopy.text("Breach timeline")
          ) : (
            <>{expansionCopy.text("Breach timeline · ")}{breaches?.totalBreaches ?? 0}{expansionCopy.text(" total ·")}{" "}
              {breaches?.softBreaches ?? 0}{expansionCopy.text(" soft · ")}{breaches?.hardBreaches ?? 0}{expansionCopy.text(" hard")}</>
          )}
        </h2>
        {breachFailure ? (
          <LoadFailureLine failure={breachFailure} what="breaches" onRetry={() => void refresh()} busy={busy} />
        ) : (
          <BreachTable rows={breaches?.rows ?? []} />
        )}
      </section>
    </div>
  );
}

type LoadFailure = { kind: "denied" | "failed" };

function loadFailureOf(err: unknown): LoadFailure {
  const status = (err as { statusCode?: number } | null)?.statusCode;
  return { kind: status === 401 || status === 403 || status === 404 ? "denied" : "failed" };
}

function LoadFailureLine({
  failure,
  what,
  onRetry,
  busy,
}: {
  failure: LoadFailure;
  what: "budgets" | "breaches";
  onRetry: () => void;
  busy: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <p role="alert" data-budget-center-failure={failure.kind} style={{ color: "#b91c1c", fontSize: 12 }}>
      {failure.kind === "denied"
        ? expansionCopy.text(`You do not have access to this workspace's ${what}.`)
        : expansionCopy.text(`The ${what} could not be loaded. This is not the same as having none.`)}{" "}
      {failure.kind === "failed" ? (
        <button type="button" onClick={onRetry} disabled={busy} style={primaryButton}>{expansionCopy.text("Try again")}</button>
      ) : null}
    </p>
  );
}

function SpendTable({ rows }: { rows: ReadonlyArray<BudgetSpendRow> }) {
  const expansionCopy = useExpansionCopy();
  if (rows.length === 0) {
    return <p style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("No active budgets.")}</p>;
  }
  return (
    <table data-budget-spend-table style={tableStyle}>
      <thead>
        <tr style={{ textAlign: "left", color: "#475569" }}>
          <th style={th}>{expansionCopy.text("Scope")}</th>
          <th style={th}>{expansionCopy.text("Target")}</th>
          <th style={th}>{expansionCopy.text("Provider")}</th>
          <th style={th}>{expansionCopy.text("Period")}</th>
          <th style={th}>{expansionCopy.text("Soft $")}</th>
          <th style={th}>{expansionCopy.text("Hard $")}</th>
          <th style={th}>{expansionCopy.text("Spent $")}</th>
          <th style={th}>{expansionCopy.text("Remaining $")}</th>
          <th style={th}>{expansionCopy.text("Projected $")}</th>
          <th style={th}>{expansionCopy.text("Status")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={r.budgetId}
            data-budget-spend-row={r.budgetId}
            data-budget-threshold={r.thresholdStatus}
          >
            <td style={td}>{expansionCopy.text(identifierLabel(r.scope))}</td>
            <td style={td}>
              {r.scopeTargetId ? <code>{r.scopeTargetId.slice(0, 8)}{expansionCopy.text("…")}</code> : "—"}
            </td>
            <td style={td}>
              {r.provider ? (
                <>
                  {expansionCopy.text(intelligenceProviderLabel(r.provider))}
                  <code
                    data-identifier
                    style={{ display: "block", fontSize: 11, color: "var(--ink-muted)" }}
                  >
                    {r.provider}
                  </code>
                </>
              ) : (
                "—"
              )}
            </td>
            <td style={td}>{expansionCopy.text(identifierLabel(r.period))}</td>
            <td style={td}>{expansionCopy.text("$")}{(r.softLimitUsdMicros / 1_000_000).toFixed(2)}</td>
            <td style={td}>{expansionCopy.text("$")}{(r.hardLimitUsdMicros / 1_000_000).toFixed(2)}</td>
            <td style={td}>{expansionCopy.text("$")}{(r.consumedUsdMicrosThisPeriod / 1_000_000).toFixed(2)}
            </td>
            <td style={td}>{expansionCopy.text("$")}{(r.remainingUsdMicros / 1_000_000).toFixed(2)}</td>
            <td style={td}>{expansionCopy.text("$")}{(r.projectedSpendUsdMicros / 1_000_000).toFixed(2)}
            </td>
            <td style={td}>
              <ThresholdBadge status={r.thresholdStatus} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function BreachTable({ rows }: { rows: ReadonlyArray<BudgetBreachRow> }) {
  const expansionCopy = useExpansionCopy();
  if (rows.length === 0) {
    return <p style={{ color: "#475569", fontSize: 12 }}>{expansionCopy.text("No breaches in window.")}</p>;
  }
  return (
    <table data-budget-breach-table style={tableStyle}>
      <thead>
        <tr style={{ textAlign: "left", color: "#475569" }}>
          <th style={th}>{expansionCopy.text("When")}</th>
          <th style={th}>{expansionCopy.text("Threshold")}</th>
          <th style={th}>{expansionCopy.text("Scope")}</th>
          <th style={th}>{expansionCopy.text("Target")}</th>
          <th style={th}>{expansionCopy.text("Provider")}</th>
          <th style={th}>{expansionCopy.text("Period")}</th>
          <th style={th}>{expansionCopy.text("Consumed")}</th>
          <th style={th}>{expansionCopy.text("Hard")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} data-budget-breach-row={r.id} data-threshold={r.threshold}>
            <td style={td}>{formatUserDateTime(r.occurredAtUtc)}</td>
            <td style={td}>
              <strong style={{ color: r.threshold === "HARD" ? "#b91c1c" : "#a16207" }}>
                {r.threshold}
              </strong>
            </td>
            <td style={td}>{r.budgetScope}</td>
            <td style={td}>
              {r.budgetScopeTargetId ? (
                <code>{r.budgetScopeTargetId.slice(0, 8)}{expansionCopy.text("…")}</code>
              ) : (
                "—"
              )}
            </td>
            <td style={td}>{r.budgetProvider ?? expansionCopy.text("ALL")}</td>
            <td style={td}>{r.budgetPeriod}</td>
            <td style={td}>{expansionCopy.text("$")}{(r.consumedUsdMicros / 1_000_000).toFixed(2)}</td>
            <td style={td}>{expansionCopy.text("$")}{(r.hardLimitUsdMicros / 1_000_000).toFixed(2)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ThresholdBadge({ status }: { status: BudgetSpendRow["thresholdStatus"] }) {
  const color =
    status === "EXHAUSTED" || status === "BLOCK"
      ? "#b91c1c"
      : status === "WARN"
      ? "#a16207"
      : "#15803d";
  return (
    <strong style={{ color, fontSize: 11 }}>{status}</strong>
  );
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
const section = {
  background: "#fff",
  border: "1px solid rgba(15, 23, 42, 0.08)",
  borderRadius: 10,
  padding: 12,
  marginBottom: 12,
  overflowX: "auto" as const,
};
const tableStyle = { width: "100%", borderCollapse: "collapse" as const, fontSize: 12 };
const th = { padding: "6px 8px", borderBottom: "1px solid #e2e8f0" } as const;
const td = { padding: "6px 8px", borderBottom: "1px solid #f1f5f9" } as const;
