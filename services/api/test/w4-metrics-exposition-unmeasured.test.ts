/**
 * W4 (PRA-B-03) — /metrics publishes no fabricated zeros, and the Grafana rules
 * agree with the series that exist.
 *
 *   - A catalog counter with no writer in the API process is omitted from the
 *     exposition until something writes it. The list is derived from the
 *     source here, so it cannot drift silently either way.
 *   - A gauge is published only once this process has set it.
 *   - A rule whose every catalog series is unwritten reports NoData (not OK);
 *     no rule adds an unwritten series to a measured one (an empty operand
 *     empties the whole sum).
 */
import { execSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  COUNTERS_WITHOUT_API_WRITER,
  COUNTER_NAMES,
  __resetMetricsForTests,
  bump,
  buildPrometheusExposition,
  setGauge,
} from "@proovra/shared-runtime";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (p: string) => readFileSync(`${root}${p}`, "utf8");

/** Counters no API-process source names (the catalog and this list excluded). */
function computeUnwrittenCounters(): string[] {
  const files = execSync(
    'git ls-files -co --exclude-standard "services/api/src/*.ts" "services/api/src/**/*.ts" "packages/shared-runtime/src/*.ts" "packages/shared-runtime/src/**/*.ts"',
    { cwd: root, encoding: "utf8", maxBuffer: 1e8 },
  )
    .split("\n")
    .filter(Boolean)
    .filter((f) => f !== "packages/shared-runtime/src/ops/unwritten-counters.ts");
  const catalogFile = "packages/shared-runtime/src/ops/metrics.service.ts";
  const catalogSrc = read(catalogFile);
  const block = catalogSrc.slice(
    catalogSrc.indexOf("export const COUNTER_NAMES"),
    catalogSrc.indexOf("export type CounterName"),
  );
  let text = "";
  for (const f of files) {
    const t = read(f);
    text += (f === catalogFile ? t.replace(block, "") : t) + "\n";
  }
  return COUNTER_NAMES.filter((n) => !text.includes(`"${n}"`));
}

afterEach(() => __resetMetricsForTests());

describe("W4 — the exposition publishes measurements, not defaults", () => {
  it("the unwritten-counter list is exactly what the source says", () => {
    const computed = computeUnwrittenCounters().sort();
    const declared = [...COUNTERS_WITHOUT_API_WRITER].sort();
    const gainedAWriter = declared.filter((n) => !computed.includes(n));
    const lostItsWriter = computed.filter((n) => !declared.includes(n));
    expect(gainedAWriter, "now written in the API process: remove from unwritten-counters.ts").toEqual([]);
    expect(lostItsWriter, "no writer in the API process: add to unwritten-counters.ts").toEqual([]);
  });

  it("the four audited names are not published as 0", () => {
    const out = buildPrometheusExposition();
    for (const name of [
      "immutable_storage_drift_open",
      "platform_audit_chain_drift_detected_total",
      "queue_backlog_count",
      "destruction_executions_inflight",
    ]) {
      expect(out, name).not.toMatch(new RegExp(`^${name}\\b`, "m"));
    }
  });

  it("a counter with a writer here starts at a true 0; an unwritten one appears once written", () => {
    let out = buildPrometheusExposition();
    expect(out).toMatch(/^alert_sent\{[^}]*\} 0$/m);
    expect(out).not.toMatch(/^siu_pii_revealed_total\b/m);
    bump("siu_pii_revealed_total" as never);
    out = buildPrometheusExposition();
    expect(out).toMatch(/^siu_pii_revealed_total\{[^}]*\} 1$/m);
  });

  it("a gauge appears only once set, with the value set (0 included)", () => {
    expect(buildPrometheusExposition()).not.toMatch(/^operational_incidents_open\b/m);
    setGauge("operational_incidents_open", 0);
    expect(buildPrometheusExposition()).toMatch(/^operational_incidents_open\{[^}]*\} 0$/m);
  });
});

describe("W4 — Grafana rules are consistent with the series that exist", () => {
  const unwritten = new Set(COUNTERS_WITHOUT_API_WRITER);
  const catalog = new Set<string>(COUNTER_NAMES);
  const PROMQL_WORDS = new Set(["rate", "increase", "sum", "by", "avg_over_time", "histogram_quantile", "bool", "le", "job"]);
  const dir = "infra/grafana/alerts/";
  const rules = readdirSync(`${root}${dir}`)
    .filter((f) => f.endsWith(".yaml"))
    .flatMap((f) =>
      read(`${dir}${f}`)
        .split(/\n {6}- uid: /)
        .slice(1)
        .map((block) => {
          const exprs = [...block.matchAll(/expr: \|\n([\s\S]*?)\n\s+(?:annotations|- refId|relativeTime)/g)]
            .map((m) => m[1]!)
            .join(" ");
          const all = [...new Set([...exprs.matchAll(/\b([a-z_][a-z0-9_]*)\b(?=\s*[[{])/g)].map((m) => m[1]!))].filter(
            (n) => !PROMQL_WORDS.has(n),
          );
          const series = all.filter((n) => catalog.has(n));
          return {
            uid: block.split("\n")[0]!,
            noData: /noDataState: (\w+)/.exec(block)?.[1],
            exprs,
            all,
            series,
          };
        }),
    );

  it("finds the rules", () => {
    expect(rules.length).toBeGreaterThan(20);
  });

  it("a rule that reads only unwritten series reports NoData, never OK", () => {
    // (A rule that also reads another source — e.g. trace span metrics through
    // `or` — is evaluated from that source; the absent branch drops out.)
    for (const r of rules) {
      if (r.all.length > 0 && r.all.every((n) => unwritten.has(n))) {
        expect(r.noData, r.uid).toBe("NoData");
      }
    }
  });

  it("no rule adds an unwritten series to a measured one", () => {
    for (const r of rules) {
      const mixed = r.series.some((n) => unwritten.has(n)) && r.series.some((n) => !unwritten.has(n));
      if (mixed) expect(/\+\s*sum/.test(r.exprs), r.uid).toBe(false);
    }
  });
});
