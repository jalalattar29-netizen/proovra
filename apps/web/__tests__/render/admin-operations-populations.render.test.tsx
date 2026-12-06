/**
 * OA-07 / OA-46 — /admin/operations: the posture tiles and the list share one
 * population, and a tile's drill-down reproduces exactly what the tile counted.
 *
 *   * the severity tiles are the UNRESOLVED incidents by severity; selecting
 *     one requests `status=UNRESOLVED&severity=…` and the list then holds the
 *     number of rows the tile shows;
 *   * the current / stale / historical tiles add up to "Unresolved"; selecting
 *     one requests `currency=…`;
 *   * each row says which of the three it is;
 *   * a capped page states the real total ("of 253"), never the page size.
 *
 * The API double below applies the route's own filter semantics to a fixed set
 * of incidents, so the assertions are about the request the page makes and the
 * rows it renders, not about a canned response.
 */

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, cleanup, fireEvent } from "@testing-library/react";

const WS = "11111111-1111-4111-8111-111111111111";
const ME = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const NOW = "2026-12-05T12:50:00.000Z";

type Row = { id: string; severity: string; status: string; currency: "current" | "stale" | "historical" | null };

// 3 critical (2 current, 1 stale), 1 high historical, 2 warning (1 current, 1
// historical), and one RESOLVED warning that no unresolved figure may count.
const ALL: Row[] = [
  { id: "a", severity: "CRITICAL", status: "OPEN", currency: "current" },
  { id: "b", severity: "CRITICAL", status: "ACKNOWLEDGED", currency: "current" },
  { id: "c", severity: "CRITICAL", status: "OPEN", currency: "stale" },
  { id: "d", severity: "HIGH", status: "OPEN", currency: "historical" },
  { id: "e", severity: "WARNING", status: "OPEN", currency: "historical" },
  { id: "g", severity: "WARNING", status: "OPEN", currency: "current" },
  { id: "f", severity: "WARNING", status: "RESOLVED", currency: null },
];

const H = vi.hoisted(() => ({ requests: [] as string[], serverTotalOverride: null as number | null }));

function project(r: Row) {
  return {
    id: r.id,
    teamId: null,
    scope: "PLATFORM",
    category: "WORKER",
    severity: r.severity,
    status: r.status,
    title: `Incident ${r.id}`,
    safeSummary: `Incident ${r.id} summary`,
    occurrenceCount: 1,
    firstSeenAtUtc: NOW,
    lastSeenAtUtc: NOW,
    acknowledgedAtUtc: null,
    resolvedAtUtc: null,
    assignedOperatorUserId: null,
    runbookSlug: null,
    relatedEvidenceId: null,
    relatedJobId: null,
    relatedProvider: null,
    affected: null,
    lifecycle: { resolutionAuthority: "OPERATOR_DECISION", resolvableByOperator: true, requiresResolutionNote: false },
    currency: r.currency,
    currencyReason: r.currency ? `reason for ${r.currency}` : null,
    // PRA-D-06 — only "a" has a probe confirmation.
    lastConfirmedAtUtc: r.id === "a" ? NOW : null,
  };
}

function serve(path: string) {
  const q = new URL(path, "https://api.test.invalid").searchParams;
  const unresolved = ALL.filter((r) => r.status === "OPEN" || r.status === "ACKNOWLEDGED");
  let list = ALL.slice();
  const status = q.get("status");
  if (status === "UNRESOLVED") list = unresolved.slice();
  else if (status) list = list.filter((r) => r.status === status);
  const severity = q.get("severity");
  if (severity) list = list.filter((r) => r.severity === severity);
  const currency = q.get("currency");
  if (currency) list = list.filter((r) => r.currency === currency);

  const zero = () => ({ current: 0, stale: 0, historical: 0 });
  const severityBreakdown: Record<string, number> = { CRITICAL: 0, HIGH: 0, WARNING: 0, INFO: 0 };
  const bySeverity: Record<string, ReturnType<typeof zero>> = { CRITICAL: zero(), HIGH: zero(), WARNING: zero(), INFO: zero() };
  const total = zero();
  for (const r of unresolved) {
    severityBreakdown[r.severity] += 1;
    bySeverity[r.severity][r.currency!] += 1;
    total[r.currency!] += 1;
  }
  return {
    items: list.map(project),
    severityBreakdown,
    statusBreakdown: { OPEN: 5, ACKNOWLEDGED: 1, RESOLVED: 1, SUPPRESSED: 0 },
    unresolvedCount: unresolved.length,
    currencyBreakdown: { total, bySeverity, examined: unresolved.length, partial: false, staleAfterMinutes: 45 },
    totalIncidents: H.serverTotalOverride ?? list.length,
    returnedCount: list.length,
    limit: 200,
    truncated: (H.serverTotalOverride ?? list.length) > list.length,
  };
}

vi.mock("../../lib/api", () => ({
  apiFetch: async (path: string) => {
    if (path.startsWith("/v1/admin/incidents")) {
      H.requests.push(path);
      return serve(path);
    }
    if (path.startsWith("/v1/admin/security-events")) {
      return { items: [], nextCursor: null, hasMore: false };
    }
    return {};
  },
  readApiToken: () => null,
  apiBaseUrl: () => "https://api.test.invalid",
  ApiError: class ApiError extends Error {},
}));

vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/admin/operations",
  useParams: () => ({}),
}));

import { PlatformContextProvider } from "../../lib/platform-context";
import {
  AUTHORITY_SCHEMA_VERSION,
  CAPABILITY_SCHEMA_VERSION,
  NAVIGATION_SCHEMA_VERSION,
} from "../../lib/platform-context/types";
import { ToastProvider } from "../../components/ui";
import { ConfirmActionProvider } from "../../components/ui/ConfirmActionModal";
import AdminOperationsPage from "../../app/(app)/admin/operations/page";

const envelope = {
  authoritySchemaVersion: AUTHORITY_SCHEMA_VERSION,
  capabilitySchemaVersion: CAPABILITY_SCHEMA_VERSION,
  navigationSchemaVersion: NAVIGATION_SCHEMA_VERSION,
  capabilities: {},
  diagnostics: { requestId: "test" },
  workspace: { id: WS, name: "Platform", status: "active", scope: "TEAM" },
  activeSpace: { type: "TEAM", id: WS, displayName: "Platform", roleLabel: "Admin" },
  contextOptions: {
    personalSpace: null,
    ownedWorkspaces: [],
    organizations: [],
    activeContext: { workspaceId: WS, kind: "ORGANIZATION", organizationId: null, displayName: "Platform" },
  },
  account: { userId: ME, accountPlan: "PRO", accountStatus: "active" },
  user: { id: ME },
  flags: { isEnterpriseWorkspace: false },
  platform: { isPlatformAdmin: true },
};

async function settle() {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

async function mount() {
  render(
    <PlatformContextProvider testEnvelope={envelope as never}>
      <ToastProvider>
        <ConfirmActionProvider>
          <AdminOperationsPage />
        </ConfirmActionProvider>
      </ToastProvider>
    </PlatformContextProvider>,
  );
  await settle();
}

const tile = (name: string) =>
  document.querySelector<HTMLButtonElement>(`[data-testid="admin-operations-tile-${name}"]`)!;
const tileValue = (name: string) => Number(tile(name).querySelector(".admin-stat-value")!.textContent);
const listedIds = () =>
  Array.from(document.querySelectorAll("[data-incident-resolve]")).map((el) => el.getAttribute("data-incident-resolve"));
const lastQuery = () => new URL(H.requests[H.requests.length - 1]!, "https://api.test.invalid").searchParams;

describe("OA-07 / OA-46 — operations posture tiles and their drill-downs", () => {
  beforeEach(() => {
    H.requests.length = 0;
    H.serverTotalOverride = null;
  });
  afterEach(() => cleanup());

  it("the severity tiles add up to Unresolved and do not count the resolved incident", async () => {
    await mount();
    expect(tileValue("unresolved")).toBe(6);
    const sum = tileValue("CRITICAL") + tileValue("HIGH") + tileValue("WARNING") + tileValue("INFO");
    expect(sum).toBe(tileValue("unresolved"));
    // Two unresolved warnings exist; the third warning is RESOLVED.
    expect(tileValue("WARNING")).toBe(2);
    expect(tile("CRITICAL").textContent).toMatch(/2 current · 1 stale · 0 historical/);
  });

  it("selecting a severity tile requests exactly its population and lists that many rows", async () => {
    await mount();
    for (const severity of ["CRITICAL", "HIGH", "WARNING"] as const) {
      const counted = tileValue(severity);
      await act(async () => {
        fireEvent.click(tile(severity));
      });
      await settle();
      expect(lastQuery().get("status")).toBe("UNRESOLVED");
      expect(lastQuery().get("severity")).toBe(severity);
      expect(lastQuery().get("currency")).toBeNull();
      expect(listedIds().length, severity).toBe(counted);
      // The tiles are a property of the population, not of the list filter.
      expect(tileValue(severity)).toBe(counted);
      expect(tile(severity).getAttribute("aria-pressed")).toBe("true");
    }
    expect(listedIds().sort()).toEqual(["e", "g"]);
  });

  it("current, stale and historical add up to Unresolved, and each tile lists its own rows", async () => {
    await mount();
    expect(tileValue("current") + tileValue("stale") + tileValue("historical")).toBe(tileValue("unresolved"));
    const expected = { current: ["a", "b", "g"], stale: ["c"], historical: ["d", "e"] } as const;
    for (const currency of ["current", "stale", "historical"] as const) {
      await act(async () => {
        fireEvent.click(tile(currency));
      });
      await settle();
      expect(lastQuery().get("status")).toBe("UNRESOLVED");
      expect(lastQuery().get("currency")).toBe(currency);
      expect(listedIds().sort(), currency).toEqual([...expected[currency]].sort());
      expect(listedIds().length).toBe(tileValue(currency));
    }
  });

  it("every unresolved row says whether it is current, stale or historical", async () => {
    await mount();
    await act(async () => {
      fireEvent.click(tile("unresolved"));
    });
    await settle();
    const badges = Array.from(document.querySelectorAll("[data-incident-currency]"));
    expect(badges.map((b) => b.getAttribute("data-incident-currency")).sort()).toEqual(
      ["current", "current", "current", "historical", "historical", "stale"].sort(),
    );
    expect(badges.find((b) => b.getAttribute("data-incident-currency") === "stale")!.textContent).toBe("Stale");
    expect(badges[0]!.getAttribute("title")).toMatch(/^reason for /);
  });

  it("a capped page states the server's total rather than implying the page is the population", async () => {
    H.serverTotalOverride = 253;
    await mount();
    const count = document.querySelector('[data-testid="admin-operations-count"]')!;
    expect(count.textContent).toMatch(/253/);
    expect(count.textContent).not.toMatch(/^5 conditions?$/);
  });

  it("PRA-D-06 a row states when its recovery probe last confirmed it, and only a row that has one", async () => {
    await mount();
    const confirmed = Array.from(document.querySelectorAll("[data-incident-last-confirmed]"));
    expect(confirmed.length).toBe(1);
    expect(confirmed[0]!.getAttribute("data-incident-last-confirmed")).toBe(NOW);
    expect(confirmed[0]!.textContent).toMatch(/confirmed/);
    expect(confirmed[0]!.getAttribute("title")).toMatch(/^Last confirmed by its recovery probe/);
  });
});
