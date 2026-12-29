"use client";
import { useOptionalLocale } from "../../lib/locale-context";
import { monitoringMeta } from "../../lib/monitoring-meta-de";

/**
 * Closure 2026-11-29 (UX-07, UX-08) — ONE metric card for Monitoring
 * (Deadlines, Metrics, Escalation analytics), built on the Workload cards'
 * pattern (MultiStageReviewSummaryCard): `.app-metric-card` with a FIXED
 * categorical tone per figure. The tone says WHAT the figure is about (queue,
 * deadline, escalation, quality, outcome); it never changes with the value.
 *
 * Operational severity is a separate, explicit layer:
 *   - `state` adds a worded badge ("Needs attention" / "Watch"). Only callers
 *     with an objective rule set it (a deadline has passed, a critical
 *     escalation is active). No percentage thresholds are invented here.
 *   - a figure of 0 keeps the category rail but shows the number in the
 *     heading ink, so "Overdue 0" never reads as an alarm.
 *
 * A missing figure (`value === null`) is never a fabricated 0: it shows a
 * small dash and `emptyText` says why (no reviews decided, no QC samples, …).
 * `meta` carries the window, unit or sample size ("of 12 reviews").
 */
import type { ReactNode } from "react";

import { AppStatusBadge } from "../app-primitives";

export type MonitoringCardIdentity = "info" | "accent" | "success" | "warning" | "danger" | "neutral";
export type MonitoringCardState = "attention" | "watch" | null;

export function MonitoringCard({
  identity,
  label,
  value,
  emptyText,
  meta,
  state = null,
  title,
  dataKey,
  metricKey,
}: {
  identity: MonitoringCardIdentity;
  label: string;
  /** null = not computable: rendered as an explained empty figure, never 0. */
  value: number | string | null;
  emptyText?: string;
  meta?: ReactNode;
  state?: MonitoringCardState;
  title?: string;
  /** Stable test/automation key. */
  dataKey?: string;
  /** Kept for the Metrics cards' existing data-reviewer-metric-card hook. */
  metricKey?: string;
}) {
  const locale = useOptionalLocale();
  const empty = value === null;
  const zero = value === 0;
  return (
    <div
      className="app-metric-card"
      data-app-metric-tone={identity}
      data-monitoring-card={dataKey ?? label}
      data-reviewer-metric-card={metricKey}
      data-monitoring-card-identity={identity}
      data-monitoring-card-state={state ?? "none"}
      data-app-metric-zero={zero || undefined}
      data-app-metric-empty={empty || undefined}
      title={title}
    >
      <div className="app-metric-card__value" aria-hidden={empty || undefined}>
        {empty ? "—" : value}
      </div>
      <div className="app-metric-card__label">
        {label}
        {state ? (
          <>
            {" "}
            <AppStatusBadge tone={state === "attention" ? "red" : "amber"} data-monitoring-card-badge={state}>
              {locale === "de" ? (state === "attention" ? "Handlungsbedarf" : "Beobachten") : (state === "attention" ? "Needs attention" : "Watch")}
            </AppStatusBadge>
          </>
        ) : null}
      </div>
      {empty ? (
        <div className="app-metric-card__meta" data-monitoring-card-empty>
          {monitoringMeta(emptyText ?? "No data yet.", locale)}
        </div>
      ) : meta ? (
        <div className="app-metric-card__meta">{typeof meta === "string" ? monitoringMeta(meta, locale) : meta}</div>
      ) : null}
    </div>
  );
}
