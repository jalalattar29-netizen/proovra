/**
 * Team review closure — Monitoring consistency (section K) for Deadlines,
 * Workload, Quality and Metrics.
 *
 *   - A failed read is never presented as a legitimate empty state or as zeros
 *     (HTTP 500 and a lost answer — fetch rejecting — alike), and offers Retry.
 *   - A figure keeps its window: switching the range never leaves the previous
 *     range's figures under the new range's label.
 *   - Category colours follow MONITORING_CARD_IDENTITY on every card, and the
 *     escalation trend bars take their cards' colours (no alarm red for
 *     "opened").
 *   - No invented severity: the capacity score is the number, no band word, no
 *     red/amber tone.
 *   - A deadline count the server classified only in part is a lower bound
 *     ("5000+"), never the exact figure.
 *
 * Real sections, real apiFetch over a stubbed fetch, RTL cleanup().
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/reviewer-ops/sla",
  useParams: () => ({}),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { PlatformContextProvider } from "../../lib/platform-context";
import {
  AUTHORITY_SCHEMA_VERSION,
  CAPABILITY_SCHEMA_VERSION,
  NAVIGATION_SCHEMA_VERSION,
} from "../../lib/platform-context/types";
import { ToastProvider } from "../../components/ui";
import { ConfirmActionProvider } from "../../components/ui/ConfirmActionModal";
import {
  DeadlinesSection,
  EscalationAnalyticsPanel,
  WorkloadSection,
} from "../../app/(app)/reviewer-ops/sla/_sections";
import { MetricsSection } from "../../app/(app)/review/metrics/_section";
import { QcSection } from "../../app/(app)/review/qc/_section";
import { MONITORING_CARD_IDENTITY } from "../../lib/reviewer-workspace/monitoring-card-identity";
import { setActiveWorkspaceId } from "../../lib/api";

const WS = "88888888-8888-4888-8888-888888888888";
const REVIEWER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

type Reply = { status: number; body: unknown } | "network" | "pending";
type Responder = (path: string) => Reply | null;
let responder: Responder = () => null;
let calls: string[] = [];

beforeEach(() => {
  calls = [];
  setActiveWorkspaceId(WS);
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    calls.push(path);
    const r = responder(path) ?? { status: 404, body: { error: { code: "not_found" } } };
    if (r === "network") throw new TypeError("Failed to fetch");
    if (r === "pending") return new Promise<Response>(() => {});
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
});
afterEach(() => cleanup());

function envelope() {
  return {
    authoritySchemaVersion: AUTHORITY_SCHEMA_VERSION,
    capabilitySchemaVersion: CAPABILITY_SCHEMA_VERSION,
    navigationSchemaVersion: NAVIGATION_SCHEMA_VERSION,
    capabilities: {
      EVIDENCE_VIEW: true,
      EVIDENCE_MANAGE: true,
      REVIEWER_OPS_VIEW: true,
      REVIEWER_OPS_ACT: true,
      SLA_VIEW: true,
      ESCALATIONS_VIEW: true,
      REVIEW_ASSIGN: true,
      BULK_ACTIONS: true,
    },
    diagnostics: { requestId: "team-review-monitoring-consistency" },
    user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: null, displayName: null, firstName: null, lastName: null, avatarUrl: null, locale: null, timezone: null },
    workspace: { id: WS, name: "Personal Space", status: "active", scope: "PERSONAL", membership: { role: "OWNER" } },
    activeSpace: { type: "PERSONAL", id: WS, displayName: "Personal Space", roleLabel: "Owner" },
    personalSpace: { id: WS, status: "active" },
    contextOptions: {
      personalSpace: null,
      ownedWorkspaces: [],
      organizations: [],
      activeContext: { workspaceId: WS, kind: "PERSONAL", organizationId: null, displayName: "Personal Space" },
    },
    account: { accountPlan: "TEAM", accountStatus: "active" },
    flags: { isEnterpriseWorkspace: false },
    platform: { isPlatformAdmin: false },
    planFeatures: { reviewerOperationsIncluded: true, reviewQueuesIncluded: true, externalReviewIncluded: true },
  };
}

async function settle() {
  for (let i = 0; i < 14; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

function mount(node: React.ReactNode) {
  return render(
    <PlatformContextProvider testEnvelope={envelope() as never}>
      <ToastProvider>
        <ConfirmActionProvider>{node}</ConfirmActionProvider>
      </ToastProvider>
    </PlatformContextProvider>,
  );
}

const DASHBOARD = {
  counts: { byStage: { QUEUED: 3 }, openByStage: { QUEUED: 3 }, closedByStage: {}, overdue: 2, dueSoon: 1, unassigned: 3, assignedToMe: 0, escalatedReviews: 1 },
  openEscalations: 1,
  criticalEscalationsOpen: 0,
  workloadTop: [
    {
      reviewerUserId: REVIEWER,
      reviewerDisplayName: "Rae Viewer",
      activeReviewCount: 4,
      overdueReviewCount: 1,
      dueSoonReviewCount: 1,
      escalatedReviewCount: 0,
      needsInfoReviewCount: 0,
      capacityScore: 12,
      computedAtUtc: "2026-11-30T10:00:00.000Z",
    },
  ],
  suggestions: [],
};

const ANALYTICS = (opened: number) => ({
  range: { startUtc: "2026-11-16T00:00:00.000Z", endUtc: "2026-11-30T00:00:00.000Z" },
  totalOpen: 1,
  totalOpenedInRange: opened,
  totalResolvedInRange: 1,
  meanResolutionMs: 3_600_000,
  byDay: [{ dayBucket: "2026-11-29", opened, resolved: 1, suppressed: 0 }],
  hotspots: [],
});

const PERFORMANCE = (active: number) => ({
  range: { startUtc: "2026-11-16T00:00:00.000Z", endUtc: "2026-11-30T00:00:00.000Z" },
  rows: [
    {
      reviewerUserId: REVIEWER,
      reviewerDisplayName: "Rae Viewer",
      active,
      completedInRange: 1,
      approvedInRange: 1,
      rejectedInRange: 0,
      overdue: 0,
      escalated: 0,
      meanResolutionMs: 3_600_000,
      slaComplianceRate: 1,
      capacityScore: 12,
    },
  ],
});

const text = () => document.body.textContent ?? "";

describe("Monitoring — a failed read is never an empty state", () => {
  for (const failure of [{ status: 500, body: { error: { code: "INTERNAL" } } } as Reply, "network" as Reply]) {
    const label = failure === "network" ? "a lost answer" : "HTTP 500";
    it(`Deadlines: ${label} on the dashboard and reminders shows errors with Retry, no zero cards`, async () => {
      responder = (p) =>
        p.startsWith("/v1/reviewer-ops/dashboard") || p.startsWith("/v1/reviewer-ops/reminders") ? failure : null;
      mount(<DeadlinesSection teamId={WS} />);
      await settle();
      expect(document.querySelector("[data-sla-dashboard-error]")).not.toBeNull();
      expect(document.querySelector("[data-sla-dashboard-retry]")).not.toBeNull();
      expect(document.querySelector("[data-sla-reminders-failed]")).not.toBeNull();
      expect(document.querySelectorAll(".app-metric-card")).toHaveLength(0);
      expect(text()).not.toMatch(/No open reviews\.|No finished reviews yet\./);
    });

    it(`Workload: ${label} on the dashboard and on reviewer performance shows errors, never "no activity"`, async () => {
      responder = (p) =>
        p.startsWith("/v1/reviewer-ops/dashboard") || p.startsWith("/v1/reviewer-ops/analytics/reviewers") ? failure : null;
      mount(<WorkloadSection teamId={WS} />);
      await settle();
      expect(document.querySelector("[data-sla-dashboard-error]")).not.toBeNull();
      expect(document.querySelector("[data-sla-reviewers-failed]")).not.toBeNull();
      expect(text()).not.toMatch(/No workload snapshot yet/);
      expect(text()).not.toMatch(/No suggestions yet/);
      expect(text()).not.toMatch(/No reviewer activity in this range/);
    });

    it(`Metrics: ${label} on metrics and on escalation analytics shows errors, never "No reviewer activity"`, async () => {
      responder = (p) =>
        p.startsWith("/v1/reviewer/metrics") || p.startsWith("/v1/reviewer-ops/analytics/escalations")
          ? failure
          : null;
      mount(
        <>
          <MetricsSection />
          <EscalationAnalyticsPanel teamId={WS} />
        </>,
      );
      await settle();
      expect(document.querySelector("[data-reviewer-metrics-error]")).not.toBeNull();
      expect(document.querySelector("[data-reviewer-metrics-empty]")).toBeNull();
      expect(document.querySelector("[data-reviewer-metrics-grid]")).toBeNull();
      expect(document.querySelector("[data-sla-analytics-failed]")).not.toBeNull();
      expect(text()).not.toMatch(/No escalations in this range/);
      expect(document.querySelectorAll(".app-metric-card")).toHaveLength(0);
    });

    it(`Quality: ${label} on QC samples shows the load error, never "No QC samples"`, async () => {
      responder = (p) => (p.startsWith("/v1/reviewer/qc/samples") ? failure : null);
      mount(<QcSection />);
      await settle();
      expect(document.querySelector("[data-qc-load-error]")).not.toBeNull();
      expect(text()).not.toMatch(/No QC samples are/);
    });
  }
});

describe("Monitoring — windows, colours, severity and bounds", () => {
  it("switching the performance range never shows the previous range's rows under the new label", async () => {
    responder = (p) => {
      if (p.startsWith("/v1/reviewer-ops/dashboard")) return { status: 200, body: DASHBOARD };
      if (p.startsWith("/v1/reviewer-ops/analytics/reviewers") && p.includes("rangeDays=14")) return { status: 200, body: PERFORMANCE(4) };
      if (p.startsWith("/v1/reviewer-ops/analytics/reviewers")) return "pending";
      return null;
    };
    mount(<WorkloadSection teamId={WS} />);
    await settle();
    expect(document.querySelector("[data-monitoring-performance-table]")).not.toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: "Reviewer performance range" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: "Last 30 days" }));
    });
    await settle();
    expect(calls.some((c) => c.includes("rangeDays=30"))).toBe(true);
    // The 14-day rows are gone while the 30-day read is in flight.
    expect(document.querySelector("[data-monitoring-performance-table]")).toBeNull();
  });

  it("switching the escalation analytics range never shows the previous range's figures under the new label", async () => {
    responder = (p) => {
      if (p.startsWith("/v1/reviewer-ops/analytics/escalations") && p.includes("rangeDays=14")) return { status: 200, body: ANALYTICS(3) };
      if (p.startsWith("/v1/reviewer-ops/analytics/escalations")) return "pending";
      return null;
    };
    mount(<EscalationAnalyticsPanel teamId={WS} />);
    await settle();
    expect(text()).toContain("Last 14 days");
    await act(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: "Escalation analytics range" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: "Last 30 days" }));
    });
    await settle();
    expect(document.querySelectorAll("[data-monitoring-escalation-analytics] .app-metric-card")).toHaveLength(0);
    expect(text()).toContain("Loading analytics");
  });

  it("every card carries its category colour; the trend bars use the cards' colours", async () => {
    responder = (p) => {
      if (p.startsWith("/v1/reviewer-ops/dashboard")) return { status: 200, body: DASHBOARD };
      if (p.startsWith("/v1/reviewer-ops/reminders")) return { status: 200, body: { reminders: [] } };
      if (p.startsWith("/v1/reviewer-ops/analytics/escalations")) return { status: 200, body: ANALYTICS(2) };
      return null;
    };
    mount(
      <>
        <DeadlinesSection teamId={WS} />
        <EscalationAnalyticsPanel teamId={WS} />
      </>,
    );
    await settle();
    const identity = (label: string) =>
      document.querySelector(`[data-monitoring-card="${label}"]`)?.getAttribute("data-monitoring-card-identity");
    expect(identity("Unassigned reviews")).toBe(MONITORING_CARD_IDENTITY.unassigned);
    expect(identity("Reviews due soon")).toBe(MONITORING_CARD_IDENTITY.dueSoon);
    expect(identity("Overdue reviews")).toBe(MONITORING_CARD_IDENTITY.overdue);
    expect(identity("Assigned to me")).toBe(MONITORING_CARD_IDENTITY.assignedToMe);
    expect(identity("Escalated reviews")).toBe(MONITORING_CARD_IDENTITY.escalatedReviews);
    expect(identity("Active escalations")).toBe(MONITORING_CARD_IDENTITY.activeEscalations);
    expect(identity("Critical active escalations")).toBe(MONITORING_CARD_IDENTITY.criticalEscalations);
    expect(identity("Active now")).toBe(MONITORING_CARD_IDENTITY.activeNow);
    expect(identity("Opened in range")).toBe(MONITORING_CARD_IDENTITY.openedInRange);
    expect(identity("Resolved in range")).toBe(MONITORING_CARD_IDENTITY.resolvedInRange);
    expect(identity("Mean resolution")).toBe(MONITORING_CARD_IDENTITY.meanResolution);
    // A zero figure carries no severity badge; a passed deadline does (objective rule).
    expect(document.querySelector('[data-monitoring-card="Critical active escalations"]')!.getAttribute("data-monitoring-card-state")).toBe("none");
    expect(document.querySelector('[data-monitoring-card="Overdue reviews"]')!.getAttribute("data-monitoring-card-state")).toBe("attention");
    // Trend bars: opened = info, resolved = success — never the risk red.
    const html = document.querySelector("[data-monitoring-escalation-analytics]")!.innerHTML;
    expect(html).not.toMatch(/status-risk-solid/);
    expect(html).toMatch(/var\(--info/);
    expect(html).toMatch(/var\(--success-standard/);
    expect(document.querySelector("[data-monitoring-trend-legend]")!.textContent).toMatch(/Opened.*Resolved/);
  });

  it("the capacity score is the number, with no invented band word or severity tone", async () => {
    responder = (p) => {
      if (p.startsWith("/v1/reviewer-ops/dashboard")) return { status: 200, body: DASHBOARD };
      if (p.startsWith("/v1/reviewer-ops/analytics/reviewers")) return { status: 200, body: PERFORMANCE(4) };
      return null;
    };
    mount(<WorkloadSection teamId={WS} />);
    await settle();
    const cells = Array.from(document.querySelectorAll("[data-capacity-score]"));
    expect(cells.length).toBeGreaterThan(0);
    for (const c of cells) expect(c.textContent).toBe("12 / 100");
    expect(document.querySelector("[data-capacity-band]")).toBeNull();
    expect(text()).not.toMatch(/\b(low|limited)\b/);
    expect(document.querySelector("[data-monitoring-performance-definitions]")!.textContent).toMatch(/On time/);
  });

  it("a deadline count classified only in part reads as a lower bound", async () => {
    responder = (p) => {
      if (p.startsWith("/v1/reviewer-ops/dashboard")) {
        return { status: 200, body: { ...DASHBOARD, counts: { ...DASHBOARD.counts, overdue: 5000, dueSoon: 0, slaCountsCapped: true } } };
      }
      if (p.startsWith("/v1/reviewer-ops/reminders")) return { status: 200, body: { reminders: [] } };
      return null;
    };
    mount(<DeadlinesSection teamId={WS} />);
    await settle();
    const value = (label: string) =>
      document.querySelector(`[data-monitoring-card="${label}"] .app-metric-card__value`)!.textContent;
    expect(value("Overdue reviews")).toBe("5000+");
    expect(value("Reviews due soon")).toBe("0+");
  });
});
