/**
 * OA-46 — the currency of the UNRESOLVED incident population, read once.
 *
 * The classification itself is the shared, pure `classifyIncidentCurrency`
 * (`@proovra/shared-runtime`): this module only reads the rows it needs and
 * hands them to it, so the platform incident list, its tiles, the health
 * snapshot and the Overview headline all count with ONE rule. It reads; it
 * never writes, resolves or hides an incident.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import {
  classifyIncidentCurrency,
  summariseIncidentCurrency,
  type IncidentCurrency,
  type IncidentCurrencySummary,
} from "@proovra/shared-runtime";

import { prisma as defaultPrisma } from "../../db.js";
/**
 * The statuses the platform incident feed has always called "Unresolved":
 * OPEN + ACKNOWLEDGED — the two an operator still has to act on. SUPPRESSED is
 * deliberately not in it here (its notifications are paused by a person's
 * decision); it keeps its own figure in `statusBreakdown` and its own filter.
 * The snapshot's `unresolvedDurable` counts the same two.
 */
export const PLATFORM_FEED_UNRESOLVED_STATUSES = ["OPEN", "ACKNOWLEDGED"] as const;

/**
 * The most unresolved rows one read classifies. Past it the counts are a
 * floor and the result says so (`partial`), rather than presenting a bounded
 * read as the population.
 */
export const INCIDENT_CURRENCY_READ_CAP = 5000;

export type UnresolvedIncidentCurrency = {
  /** OPEN + ACKNOWLEDGED, by currency and by severity × currency. */
  unresolved: IncidentCurrencySummary;
  /** OPEN only — the population the platform headline is decided on. */
  open: IncidentCurrencySummary;
  /** Rows classified. */
  examined: number;
  /** True when more unresolved rows exist than were classified. */
  partial: boolean;
  /** The ids in each currency, for a list filter that must agree with the counts. */
  idsByCurrency: Record<IncidentCurrency, string[]>;
  /** id → reading, for projecting the field onto list rows. */
  byId: Map<string, { currency: IncidentCurrency; reason: string; rule: string }>;
  evaluatedAtUtc: string;
};

export async function readUnresolvedIncidentCurrency(
  options: {
    /** Extra narrowing (tenant, category). Status is always OPEN + ACKNOWLEDGED. */
    where?: Prisma.OperationalIncidentWhereInput;
    nowMs?: number;
  } = {},
  client: PrismaClient = defaultPrisma,
): Promise<UnresolvedIncidentCurrency> {
  const nowMs = options.nowMs ?? Date.now();
  const rows = await client.operationalIncident.findMany({
    where: {
      AND: [options.where ?? {}, { status: { in: [...PLATFORM_FEED_UNRESOLVED_STATUSES] } }],
    },
    select: {
      id: true,
      status: true,
      severity: true,
      sourceId: true,
      category: true,
      fingerprint: true,
      lastSeenAtUtc: true,
      // PRA-D-06 — the probe confirmation the reading states.
      lastConfirmedAtUtc: true,
    },
    orderBy: { id: "asc" },
    take: INCIDENT_CURRENCY_READ_CAP + 1,
  });
  const partial = rows.length > INCIDENT_CURRENCY_READ_CAP;
  const page = partial ? rows.slice(0, INCIDENT_CURRENCY_READ_CAP) : rows;

  const idsByCurrency: Record<IncidentCurrency, string[]> = { current: [], stale: [], historical: [] };
  const byId = new Map<string, { currency: IncidentCurrency; reason: string; rule: string }>();
  for (const row of page) {
    const reading = classifyIncidentCurrency(row, nowMs);
    idsByCurrency[reading.currency].push(row.id);
    byId.set(row.id, reading);
  }
  const shaped = page.map((r) => ({ ...r, severity: String(r.severity) }));
  return {
    unresolved: summariseIncidentCurrency(shaped, nowMs),
    open: summariseIncidentCurrency(
      shaped.filter((r) => String(r.status) === "OPEN"),
      nowMs,
    ),
    examined: page.length,
    partial,
    idsByCurrency,
    byId,
    evaluatedAtUtc: new Date(nowMs).toISOString(),
  };
}
