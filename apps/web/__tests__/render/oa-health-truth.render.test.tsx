/**
 * OA-08 / OA-09 / OA-12 / OA-36 / OA-37 / OA-44 / OA-45 — rendered.
 *
 *   Alerts (OA-08):       an empty list with an unread source is not
 *                         "No active alerts"; the unread source is named.
 *   System health:        running revisions with source and time, the web
 *                         build observed vs expected (OA-36/44); the four queue
 *                         facts (OA-45); a probe that could not be read is
 *                         shown as needing attention (OA-12); tone from the
 *                         shared state (OA-37).
 *   Observability (OA-09): the rule ribbon is green only when every rule was
 *                         evaluated; unevaluated rules are listed with reasons.
 *   Queues (OA-45):       retained failures carry their dates and do not read
 *                         "degraded"; an unreachable queue shows no counts.
 */

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, cleanup } from "@testing-library/react";

type Reply = unknown;
let getReply: (path: string) => Reply = () => {
  throw new Error("no GET fixture installed");
};

vi.mock("../../lib/api", () => ({
  apiFetch: async (path: string, init?: { method?: string }) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") throw new Error(`unexpected ${method} ${path}`);
    const reply = getReply(path);
    if (reply instanceof Error) throw reply;
    return reply;
  },
  readApiToken: () => null,
  apiBaseUrl: () => "https://api.test.invalid",
  setApiToken: () => {},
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
  usePathname: () => "/admin/platform-health",
  useParams: () => ({}),
}));

vi.mock("../../lib/platform-context", () => {
  const tenantGuard = { stamp: () => 1, isStale: () => false };
  return {
    useTeamId: () => "ws-1",
    useActiveWorkspaceId: () => "ws-1",
    useTenantGuard: () => tenantGuard,
  };
});

vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("../../components/access/AccessGate", () => ({
  AccessGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("../../components/identity-security/StepUpModal", () => {
  const control = {
    state: { kind: "idle" },
    runStepUpAction: async (fn: (headers?: Record<string, string>) => Promise<unknown>) => fn({}),
    cancel: () => {},
    closeIdle: () => {},
    startChallenge: async () => {},
    submitCode: async () => {},
  };
  return {
    useStepUpAction: () => control,
    StepUpModal: () => null,
    StepUpModalProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

// The monitoring block has its own render test; here it is a marker.
vi.mock("../../components/admin/MonitoringReadiness", () => ({
  MonitoringReadiness: () => <div data-testid="monitoring-readiness-stub" />,
}));

import { classifyQueue, classifyQueueFleet, type QueueFacts } from "@proovra/shared";
import { ToastProvider } from "../../components/ui";
import { ConfirmActionProvider } from "../../components/ui/ConfirmActionModal";
import { ADMIN_EMPTY_COPY } from "../../lib/admin/read-state";
import AdminAlertsPage from "../../app/(app)/admin/alerts/page";
import AdminPlatformHealthPage from "../../app/(app)/admin/platform-health/page";
import ObservabilityPage from "../../app/(app)/admin/platform/observability/page";
import QueuesPage from "../../app/(app)/admin/platform/queues/page";

const ISO = "2026-12-05T12:00:00.000Z";
const API_SHA = "901ba63fe05011ce0f160b9c4d187db49f2e0968";
const OTHER_SHA = "7b852996e0000000000000000000000000000000";

const realFetch = globalThis.fetch;
let webHealth: () => Promise<Response> = async () =>
  new Response(JSON.stringify({ ok: true, revision: API_SHA }), { status: 200 });

async function settle() {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

async function mount(node: React.ReactElement) {
  cleanup();
  render(
    <ToastProvider>
      <ConfirmActionProvider>{node}</ConfirmActionProvider>
    </ToastProvider>,
  );
  await settle();
  await settle();
}

beforeEach(() => {
  getReply = () => {
    throw new Error("no GET fixture installed");
  };
  webHealth = async () =>
    new Response(JSON.stringify({ ok: true, revision: API_SHA }), { status: 200 });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("/api/health")) return webHealth();
    throw new Error(`unexpected fetch ${String(input)}`);
  }) as typeof fetch;
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

const facts = (over: Partial<QueueFacts> = {}): QueueFacts => ({
  reachable: true,
  waiting: 0,
  active: 0,
  delayed: 0,
  stalled: 0,
  failed: 0,
  oldestWaitingAgeSeconds: null,
  oldestFailureAtUtc: null,
  newestFailureAtUtc: null,
  ...over,
});

function queueRows(rows: Array<{ name: string; facts: QueueFacts }>) {
  const now = Date.parse(ISO);
  return rows.map((r) => {
    const classification = classifyQueue(r.facts, now);
    return {
      queueName: r.name,
      label: r.name,
      role: "WORK" as const,
      counts: {
        waiting: r.facts.reachable ? r.facts.waiting : 0,
        active: 0,
        delayed: 0,
        failed: r.facts.reachable ? r.facts.failed : 0,
        completed: 0,
      },
      stalledCount: r.facts.stalled,
      health: classification.state === "healthy" ? "healthy" : classification.state === "failed" ? "outage" : "degraded",
      oldestWaitingAgeMs: null,
      disabledReason: null,
      classification,
    };
  });
}

const PRODUCTION_QUEUES = [
  {
    name: "report",
    facts: facts({ failed: 41, oldestFailureAtUtc: "2026-06-13T10:00:00.000Z", newestFailureAtUtc: "2026-10-19T10:00:00.000Z" }),
  },
  {
    name: "evidence-purge",
    facts: facts({ failed: 27, oldestFailureAtUtc: "2026-08-05T10:00:00.000Z", newestFailureAtUtc: "2026-08-06T10:00:00.000Z" }),
  },
  { name: "ots-upgrade", facts: facts() },
];

// ===========================================================================
// Alerts — OA-08
// ===========================================================================

const source = (id: string, outcome: "read" | "partial" | "unavailable", detail: string | null = null) => ({
  id,
  label: `LABEL:${id}`,
  outcome,
  state: outcome === "read" ? "healthy" : outcome === "partial" ? "degraded" : "unavailable",
  detail,
  observedAtUtc: ISO,
});

const ALL_READ = ["incident", "security", "operational", "delivery", "billing", "identity"].map((id) =>
  source(id, "read"),
);

describe("OA-08 — /admin/alerts withholds the all-clear when a source was not read", () => {
  const EMPTY_BODY = ADMIN_EMPTY_COPY["/admin/alerts"].body;

  it("control: nothing firing and every source read IS the empty state, and says which sources were read", async () => {
    getReply = () => ({
      items: [],
      total: 0,
      counts: { critical: 0, high: 0, medium: 0, low: 0 },
      sources: ALL_READ,
      unavailableSources: [],
      partialSources: [],
      allClear: true,
    });
    await mount(<AdminAlertsPage />);
    expect(screen.getByTestId("admin-alerts-empty")).toBeTruthy();
    expect(document.body.textContent).toContain(EMPTY_BODY);
    expect(screen.getByTestId("admin-alerts-sources-read").textContent).toContain("All 6 alert sources were read");
  });

  it("an empty list with the incident source unreadable is NOT 'no active alerts'", async () => {
    getReply = () => ({
      items: [],
      total: 0,
      counts: { critical: 0, high: 0, medium: 0, low: 0 },
      sources: [
        source("incident", "unavailable", "Operational incidents could not be read. Alerts from this source are not known."),
        ...ALL_READ.slice(1),
      ],
      unavailableSources: ["incident"],
      partialSources: [],
      allClear: false,
    });
    await mount(<AdminAlertsPage />);

    expect(screen.queryByTestId("admin-alerts-empty")).toBeNull();
    expect(document.body.textContent).not.toContain(EMPTY_BODY);
    const notice = screen.getByTestId("admin-alerts-sources-partial");
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toContain("this is not an all-clear");
    expect(notice.textContent).toContain("1 of 6 alert sources could not be fully read");
    expect(notice.textContent).toContain("LABEL:incident");
    expect(notice.textContent).toContain("Unavailable");
    expect(notice.textContent).toContain("are not known");
  });

  it("alerts beside a partly-read source are shown WITH the notice, and historical signals are marked", async () => {
    getReply = () => ({
      items: [
        { severity: "critical", source: "incident", title: "Open incident: Trusted timestamp missing", organizationId: null, createdAt: ISO, href: "/admin/operations?incident=1", currency: "current" },
        { severity: "high", source: "incident", title: "Open incident: Queue telemetry sampler delayed (retired)", organizationId: null, createdAt: ISO, href: "/admin/operations?incident=2", currency: "historical" },
        { severity: "low", source: "operational", title: "report: 41 failed jobs retained from earlier (newest 2026-10-19); not a current outage", organizationId: null, createdAt: "2026-10-19T10:00:00.000Z", href: "/admin/platform/queues", currency: "historical" },
      ],
      total: 3,
      counts: { critical: 1, high: 1, medium: 0, low: 1 },
      sources: [...ALL_READ.slice(0, 2), source("operational", "partial", "2 of 12 queues did not answer."), ...ALL_READ.slice(3)],
      unavailableSources: [],
      partialSources: ["operational"],
      allClear: false,
      currencyCounts: { current: 1, stale: 0, historical: 2 },
    });
    await mount(<AdminAlertsPage />);

    expect(screen.getByTestId("admin-alerts-sources-partial").textContent).toContain("This list is incomplete");
    expect(screen.getByTestId("admin-alerts-sources-partial").textContent).toContain("Partly read");
    const currency = screen.getByTestId("admin-alerts-currency").textContent ?? "";
    expect(currency).toContain("1 current");
    expect(currency).toContain("2 historical");
    // The historical incident keeps its severity group and is marked on the row.
    const high = screen.getByTestId("admin-alerts-group-high");
    expect(high.textContent).toContain("retired");
    expect(high.textContent).toContain("Historical");
    expect(screen.getByTestId("admin-alerts-group-critical").textContent).not.toContain("Historical");
  });
});

// ===========================================================================
// System health — OA-12 / OA-36 / OA-37 / OA-44 / OA-45
// ===========================================================================

function platformHealth(over: Record<string, unknown> = {}) {
  const queues = queueRows(PRODUCTION_QUEUES);
  return {
    generatedAtUtc: ISO,
    services: [
      { key: "api", label: "API service", status: "healthy", semantic: "healthy", lastCheckedAtUtc: ISO },
      { key: "workers", label: "Background workers", status: "healthy", semantic: "healthy", lastCheckedAtUtc: ISO, detail: `1 worker instance(s) reported within 180s. Live fleet build ${API_SHA}.` },
      { key: "queues", label: "Job queues", status: "healthy", semantic: "healthy", lastCheckedAtUtc: ISO, detail: "3 of 3 queues reachable; processing normally; no backlog; 68 retained failures on 2 queues." },
      { key: "openai", label: "OpenAI", status: "unknown", semantic: "not_measured", lastCheckedAtUtc: ISO, lastError: "No live probe." },
    ],
    now: {
      generatedAtUtc: ISO,
      activeSessions: { value: 3 },
      uploadsInProgress: { value: 0 },
      jobsPending: { value: 0 },
      openIncidents: { value: 207 },
      recentLogins: { value: 1 },
      recentAuditEvents: { value: 2 },
      queueTelemetryAgeSeconds: { value: 12 },
    },
    release: {
      evaluatedAtUtc: ISO,
      api: { revision: API_SHA, source: "SOURCE:api", observedAtUtc: ISO },
      workers: {
        source: "SOURCE:workers.",
        freshnessWindowSeconds: 180,
        measured: true,
        live: [{ workerId: "worker-1", revision: API_SHA, lastSeenAtUtc: ISO }],
        liveRevisions: [API_SHA],
        liveBuildNotReported: 0,
        stale: [],
        staleCount: 0,
        stoppedCount: 36,
        historicalRevisionCount: 36,
      },
      web: { expectedRevision: API_SHA, expectedSource: "SOURCE:web-expected", observedByApi: false, howToObserve: "" },
      alignment: { state: "aligned", health: "healthy", reason: "REASON:aligned" },
    },
    queues: {
      measuredAtUtc: ISO,
      heldFromEarlierProbe: false,
      fleet: classifyQueueFleet(queues.map((q) => q.classification)),
      queues: queues.map((q) => ({ queueName: q.queueName, label: q.label, role: q.role, classification: q.classification })),
      lastKnown: null,
    },
    probes: [
      { id: "readiness", label: "Runtime readiness", outcome: "answered", elapsedMs: 10 },
      { id: "queues", label: "Queue measurement", outcome: "answered", elapsedMs: 10 },
    ],
    ...over,
  };
}

describe("OA-36 / OA-44 — System health shows what is running, with source and time", () => {
  it("names the API and live worker builds, and keeps 'observed' and 'expected' web builds apart", async () => {
    getReply = () => platformHealth();
    await mount(<AdminPlatformHealthPage />);

    const api = screen.getByTestId("admin-platform-health-release-api").textContent ?? "";
    expect(api).toContain(API_SHA.slice(0, 12));
    expect(api).toContain("Observed.");
    expect(api).toContain("SOURCE:api");

    const workers = screen.getByTestId("admin-platform-health-release-workers").textContent ?? "";
    expect(workers).toContain("live fleet (1)");
    expect(workers).toContain(API_SHA.slice(0, 12));
    expect(workers).toContain("last heartbeat");

    const observed = screen.getByTestId("admin-platform-health-release-web-observed").textContent ?? "";
    expect(observed).toContain("Observed.");
    expect(observed).toContain(API_SHA.slice(0, 12));
    expect(observed).toContain("/api/health");

    const expected = screen.getByTestId("admin-platform-health-release-web-expected").textContent ?? "";
    expect(expected).toContain("Expected target.");
    expect(expected).toContain("SOURCE:web-expected");
    expect(expected).not.toContain("Observed.");

    expect(screen.getByTestId("admin-platform-health-release-alignment").textContent).toContain("aligned");
    expect(screen.getByTestId("admin-platform-health-release-web-alignment").textContent).toContain("Healthy");

    // History is stated as history — a count, not a list of thirty-six builds.
    const notLive = screen.getByTestId("admin-platform-health-release-not-live").textContent ?? "";
    expect(notLive).toContain("Not part of the live fleet");
    expect(notLive).toContain("36 earlier worker instances recorded a clean stop");
    expect(document.body.textContent).not.toMatch(/not on one revision/);
  });

  it("a web build that cannot be read is 'not observed' — the expected target is never shown in its place", async () => {
    webHealth = async () => new Response("nope", { status: 503 });
    getReply = () => platformHealth();
    await mount(<AdminPlatformHealthPage />);

    const observed = screen.getByTestId("admin-platform-health-release-web-observed").textContent ?? "";
    expect(observed).toContain("Not observed");
    expect(observed).not.toContain(API_SHA.slice(0, 12));
    expect(screen.getByTestId("admin-platform-health-release-web-alignment").textContent).toContain("Unavailable");
  });

  it("a web deployment on another build is a mismatch at the same severity as an API/worker mismatch", async () => {
    webHealth = async () => new Response(JSON.stringify({ ok: true, revision: OTHER_SHA }), { status: 200 });
    getReply = () => platformHealth();
    await mount(<AdminPlatformHealthPage />);
    expect(screen.getByTestId("admin-platform-health-release-web-observed").textContent).toContain(OTHER_SHA.slice(0, 12));
    expect(screen.getByTestId("admin-platform-health-release-web-alignment").textContent).toContain("Degraded");
  });

  it("a web deployment that states no build is 'not measured', never green", async () => {
    webHealth = async () => new Response(JSON.stringify({ ok: true, revision: null }), { status: 200 });
    getReply = () => platformHealth();
    await mount(<AdminPlatformHealthPage />);
    expect(screen.getByTestId("admin-platform-health-release-web-observed").textContent).toContain("Not stated");
    expect(screen.getByTestId("admin-platform-health-release-web-alignment").textContent).toContain("Not measured");
  });
});

describe("OA-45 — System health shows the four queue facts from the one measurement", () => {
  it("retained failures are counted and dated, and stated as historical", async () => {
    getReply = () => platformHealth();
    await mount(<AdminPlatformHealthPage />);
    const card = screen.getByTestId("admin-platform-health-queue-facts").textContent ?? "";
    expect(card).toContain("3 of 3 queues answered");
    expect(card).toContain("Normal on every queue that answered");
    expect(card).toContain("0 waiting, active or delayed");
    expect(card).toContain("68 on 2 queues");
    expect(card).toContain("newest");
    expect(card).toContain("oldest");
    expect(card).toContain("historical, not a current outage");
  });

  it("a measurement that did not answer is 'not known' — with no zeros", async () => {
    getReply = () =>
      platformHealth({
        queues: null,
        now: {
          generatedAtUtc: ISO,
          activeSessions: { value: 3 },
          uploadsInProgress: { value: 0 },
          jobsPending: { value: null, reason: "The queue measurement did not answer, so the backlog is not known." },
          openIncidents: { value: 207 },
          recentLogins: { value: 1 },
          recentAuditEvents: { value: 2 },
          queueTelemetryAgeSeconds: { value: 12 },
        },
      });
    await mount(<AdminPlatformHealthPage />);
    expect(screen.queryByTestId("admin-platform-health-queue-facts")).toBeNull();
    const notice = screen.getByTestId("admin-platform-health-queue-facts-unavailable").textContent ?? "";
    expect(notice).toContain("not known; they are not zero");
    expect(screen.getByTestId("admin-platform-health-now").textContent).toContain("the backlog is not known");
  });
});

describe("OA-12 / OA-37 — a probe that could not be read is shown, and tone follows the shared state", () => {
  it("unavailable rows need attention and the partial evaluation is announced", async () => {
    getReply = () =>
      platformHealth({
        services: [
          { key: "api", label: "API service", status: "healthy", semantic: "healthy", lastCheckedAtUtc: ISO },
          { key: "redis", label: "Redis", status: "unavailable", semantic: "unavailable", lastCheckedAtUtc: ISO, lastError: "The runtime readiness aggregator did not answer within 6s." },
          { key: "openai", label: "OpenAI", status: "unknown", semantic: "not_measured", lastCheckedAtUtc: ISO },
        ],
        probes: [{ id: "readiness", label: "Runtime readiness", outcome: "timed_out", elapsedMs: 6000 }],
      });
    await mount(<AdminPlatformHealthPage />);

    const attention = screen.getByTestId("admin-platform-health-attention").textContent ?? "";
    expect(attention).toContain("Redis");
    expect(attention).toContain("Unavailable");
    expect(attention).toContain("did not answer within 6s");
    // It is not filed under "no probe exists".
    expect(attention).not.toContain("OpenAI");

    const partial = screen.getByTestId("admin-platform-health-partial").textContent ?? "";
    expect(partial).toContain("Runtime readiness did not answer in time");
    expect(partial).toContain("not as healthy and not as zero");
    // The verdict counts a failed read apart from a degraded service.
    expect(document.body.textContent).toContain("1 could not be read");
    expect(document.body.textContent).not.toContain("1 subsystem degraded");
  });

  it("a status word the page does not know is 'Not measured' — never green", async () => {
    getReply = () =>
      platformHealth({
        services: [
          { key: "api", label: "API service", status: "healthy", semantic: "healthy", lastCheckedAtUtc: ISO },
          // No `semantic`, and a word outside the vocabulary (an older or newer API).
          { key: "mystery", label: "Mystery service", status: "operational", lastCheckedAtUtc: ISO },
        ],
      });
    await mount(<AdminPlatformHealthPage />);
    const healthy = screen.getByTestId("admin-platform-health-services").textContent ?? "";
    expect(healthy).toContain("API service");
    expect(healthy).not.toContain("Mystery service");
    expect(document.body.textContent).toContain("Mystery service");
    expect(document.body.textContent).toContain("Not measured");
  });

  it("the monitoring block is mounted, and still is when platform health itself fails", async () => {
    getReply = () => platformHealth();
    await mount(<AdminPlatformHealthPage />);
    expect(screen.getByTestId("monitoring-readiness-stub")).toBeTruthy();

    getReply = () => new Error("boom");
    await mount(<AdminPlatformHealthPage />);
    expect(screen.getByTestId("monitoring-readiness-stub")).toBeTruthy();
    expect(screen.queryByTestId("admin-platform-health-release")).toBeNull();
  });
});

// ===========================================================================
// Observability — OA-09
// ===========================================================================

function rule(id: string, status: "firing" | "ok" | "not_evaluated", over: Record<string, unknown> = {}) {
  return {
    id,
    metric: `metric_${id}`,
    op: ">",
    value: 0,
    severity: "CRITICAL",
    reason: `DESC:${id}`,
    window: "instant",
    status,
    evaluated: status !== "not_evaluated",
    firing: status === "firing",
    observedValue: status === "not_evaluated" ? null : status === "firing" ? 67 : 0,
    source: `SOURCE:${id}`,
    observedAtUtc: status === "not_evaluated" ? null : ISO,
    notEvaluatedReason: status === "not_evaluated" ? `WHY:${id}` : null,
    caveat: null,
    ...over,
  };
}

function snapshot() {
  const sub = (id: string, state: string, reason: string) => ({
    id,
    label: id,
    state,
    reason,
    operatorAction: state === "HEALTHY" ? null : "act",
    runbookSlug: null,
    affectedResource: null,
    observedAtUtc: ISO,
  });
  const fleet = classifyQueueFleet(queueRows(PRODUCTION_QUEUES).map((q) => q.classification));
  return {
    snapshotVersion: 1,
    scope: "PLATFORM",
    overall: { state: "CRITICAL", reason: "Open incidents — 35 critical current." },
    incidents: {
      openDurable: 205,
      unresolvedDurable: 207,
      bySeverity: { critical: 68, high: 30, warning: 107, info: 0 },
      platformInternal: 0,
      headline: "Open incidents — 35 critical current, 33 critical stale (not re-observed); 18 high historical (source retired).",
    },
    signals: { activeUnresolved: 210, incidentBacked: 205, additional: 5, byCategory: {} },
    distinctAttentionItems: 212,
    dependencies: [],
    queues: sub("queues", "HEALTHY", fleet.summary),
    queueFacts: { ...fleet, measuredAtUtc: ISO, heldFromEarlierProbe: false, lastKnownAtUtc: null },
    workers: sub("workers", "HEALTHY", "1 worker instance(s) reported within 180s."),
    search: sub("search", "HEALTHY", "ok"),
    evidencePipeline: sub("evidence_pipeline", "DEGRADED", "35 records with no trusted timestamp."),
    scheduledSweeps: [],
    evaluation: {
      lastAttemptUtc: ISO,
      lastSuccessUtc: ISO,
      freshnessSeconds: 1,
      stale: false,
      sources: [],
      partialSources: [],
      unavailableSources: [],
    },
  };
}

/** A summary tile, found by the label it shows. */
function summaryTile(label: string): HTMLElement {
  const tile = [...document.querySelectorAll<HTMLElement>(".apf-tile")].find(
    (el) => el.querySelector(".apf-tile-label")?.textContent?.toLowerCase() === label,
  );
  if (!tile) throw new Error(`no summary tile labelled "${label}"`);
  return tile;
}

function observabilityReplies(alerts: unknown) {
  return (path: string) => {
    if (path.startsWith("/v1/admin/platform/metrics")) {
      return { metrics: { uptimeSeconds: 420, counters: {}, gauges: {} } };
    }
    if (path.startsWith("/v1/admin/platform/alerts")) return alerts;
    if (path.startsWith("/v1/admin/platform/readiness")) {
      return {
        status: "HEALTHY",
        ranAtUtc: ISO,
        subsystems: [
          { id: "queues", status: "HEALTHY", reasonCode: "ok", detail: "No open platform-scope WORKER incidents at HIGH/CRITICAL severity." },
          { id: "workers", status: "HEALTHY", reasonCode: "ok", detail: "Reconcile ran." },
        ],
      };
    }
    if (path.startsWith("/v1/admin/platform/health-snapshot")) return snapshot();
    throw new Error(`no fixture for ${path}`);
  };
}

describe("OA-09 — the Observability rule ribbon cannot read as an overall all-clear", () => {
  it("'none firing' with rules not evaluated is a neutral, qualified statement that lists them", async () => {
    getReply = observabilityReplies({
      firing: [],
      counts: { total: 0, critical: 0, high: 0, warning: 0, rules: 3, evaluated: 2, notEvaluated: 1 },
      rules: [
        rule("high_severity_incident_open", "ok"),
        rule("queue_backlog_high", "ok"),
        rule("audit_chain_drift", "not_evaluated"),
      ],
      allEvaluatedAndQuiet: false,
      evaluatedAtUtc: ISO,
    });
    await mount(<ObservabilityPage />);

    const ribbon = document.querySelector("[data-alert-rule-ribbon]")!;
    expect(ribbon.getAttribute("data-alert-rule-ribbon")).toBe("partial");
    expect(ribbon.textContent).toContain("None of the 2 evaluated alert rules is firing — 1 not evaluated");
    expect(document.body.textContent).not.toContain("No alerts firing");

    // It says what it is, and points at the real state — which is CRITICAL.
    const scope = document.querySelector("[data-alert-rule-scope]")!.textContent ?? "";
    expect(scope).toContain("not the overall platform state");
    expect(scope).toContain("Critical");

    // Every rule is listed; the unevaluated one carries its reason and source.
    const row = document.querySelector('[data-alert-rule="audit_chain_drift"]')!;
    expect(row.getAttribute("data-alert-rule-status")).toBe("not_evaluated");
    expect(row.textContent).toContain("Not evaluated");
    expect(row.textContent).toContain("WHY:audit_chain_drift");
    expect(row.textContent).toContain("SOURCE:audit_chain_drift");
    expect(document.querySelector('[data-alert-rule="queue_backlog_high"]')!.textContent).toContain("Not firing");

    // The tile is not green either.
    const tile = summaryTile("alerts firing");
    expect(tile.getAttribute("data-summary-tone")).toBe("unknown");
    expect(tile.textContent).toContain("2 of 3 rules evaluated");
  });

  it("the ribbon is quiet only when the API reports every rule evaluated", async () => {
    getReply = observabilityReplies({
      firing: [],
      counts: { total: 0, critical: 0, high: 0, warning: 0, rules: 2, evaluated: 2, notEvaluated: 0 },
      rules: [rule("high_severity_incident_open", "ok"), rule("queue_backlog_high", "ok")],
      allEvaluatedAndQuiet: true,
      evaluatedAtUtc: ISO,
    });
    await mount(<ObservabilityPage />);
    const ribbon = document.querySelector("[data-alert-rule-ribbon]")!;
    expect(ribbon.getAttribute("data-alert-rule-ribbon")).toBe("quiet");
    expect(ribbon.textContent).toContain("None of the 2 alert rules is firing");
    expect(summaryTile("alerts firing").getAttribute("data-summary-tone")).toBe("healthy");
  });

  it("an API that reports no rule coverage is not treated as quiet", async () => {
    getReply = observabilityReplies({
      firing: [],
      counts: { total: 0, critical: 0, high: 0, warning: 0 },
      evaluatedAtUtc: ISO,
    });
    await mount(<ObservabilityPage />);
    const ribbon = document.querySelector("[data-alert-rule-ribbon]")!;
    expect(ribbon.getAttribute("data-alert-rule-ribbon")).toBe("partial");
    expect(ribbon.textContent).toContain("how many rules were evaluated is not reported");
  });

  it("a firing incident rule shows the value, its source and when it was read", async () => {
    getReply = observabilityReplies({
      firing: [rule("critical_severity_incident_open", "firing")],
      counts: { total: 1, critical: 1, high: 0, warning: 0, rules: 2, evaluated: 2, notEvaluated: 0 },
      rules: [rule("critical_severity_incident_open", "firing"), rule("queue_backlog_high", "ok")],
      allEvaluatedAndQuiet: false,
      evaluatedAtUtc: ISO,
    });
    await mount(<ObservabilityPage />);
    expect(document.body.textContent).toContain("1 alert firing");
    const row = document.querySelector('[data-alert-rule="critical_severity_incident_open"]')!;
    expect(row.getAttribute("data-alert-rule-status")).toBe("firing");
    expect(row.textContent).toContain("67");
    expect(row.textContent).toContain("SOURCE:critical_severity_incident_open");
    expect(row.textContent).toContain("read");
  });
});

describe("OA-45 / OA-46 — Observability reads the same queue measurement and the incident split", () => {
  it("'Queue health' is the queue measurement; the incident axis is named for what it is", async () => {
    getReply = observabilityReplies({
      firing: [],
      counts: { total: 0, critical: 0, high: 0, warning: 0, rules: 0, evaluated: 0, notEvaluated: 0 },
      rules: [],
      allEvaluatedAndQuiet: false,
      evaluatedAtUtc: ISO,
    });
    await mount(<ObservabilityPage />);

    const queueTile = summaryTile("queue health");
    expect(queueTile.textContent).toContain("68 retained failures on 2 queues");
    expect(queueTile.getAttribute("data-summary-tone")).toBe("healthy");
    const incidentTile = summaryTile("worker incident backlog");
    expect(incidentTile.textContent).toContain("WORKER incidents");
    // The heartbeat tile is the heartbeat; the reconcile sweep has its own name.
    expect(summaryTile("worker heartbeat").textContent).toContain("reported within 180s");
    expect(summaryTile("reviewer reconcile sweep").textContent).toContain("Reconcile ran");

    const factsLine = document.querySelector("[data-posture-queue-facts]")!.textContent ?? "";
    expect(factsLine).toContain("3 of 3 queues answered");
    expect(factsLine).toContain("processing normally");
    expect(factsLine).toContain("68 retained failed jobs (newest 2026-10-19, oldest 2026-06-13)");
    expect(factsLine).toContain("historical, not a current outage");

    const headline = document.querySelector("[data-posture-incident-headline]")!.textContent ?? "";
    expect(headline).toContain("35 critical current");
    expect(headline).toContain("33 critical stale");
    expect(headline).toContain("18 high historical");
  });
});

// ===========================================================================
// Queues — OA-45 / OA-12
// ===========================================================================

function queuesReplies(rows: ReturnType<typeof queueRows>, lastKnown: unknown = null) {
  return (path: string) => {
    if (path.startsWith("/v1/operations/queues/workers")) return { workers: [] };
    if (path.startsWith("/v1/operations/queues/replay-safety")) return { matrix: [] };
    if (path.startsWith("/v1/operations/queues?")) {
      return {
        queues: rows,
        summary: { queueCount: rows.length, totalFailed: 0, totalStalled: 0, degradedCount: 0 },
        measurement: {
          measuredAtUtc: ISO,
          heldFromEarlierProbe: lastKnown !== null,
          fleet: classifyQueueFleet(rows.map((q) => q.classification)),
          lastKnown,
        },
      };
    }
    throw new Error(`no fixture for ${path}`);
  };
}

describe("OA-45 — the Queues page shows the same verdict and the age of every failure", () => {
  it("queues holding only old failures read Healthy, with the dates on the card", async () => {
    const rows = queueRows(PRODUCTION_QUEUES);
    getReply = queuesReplies(rows);
    await mount(<QueuesPage />);

    expect(screen.getByTestId("queue-measurement-state").textContent).toBe("Healthy");
    expect(screen.getByTestId("queue-measurement-reachability").textContent).toContain("3 of 3 queues answered");
    expect(screen.getByTestId("queue-measurement-processing").textContent).toBe("Normal");
    const failures = screen.getByTestId("queue-measurement-failures").textContent ?? "";
    expect(failures).toContain("68 on 2 queues");
    expect(failures).toContain("newest");
    expect(failures).toContain("oldest");
    expect(failures).toContain("not a current outage");

    const overview = screen.getByTestId("queue-overview");
    expect(overview.textContent).not.toContain("Degraded");
    expect(overview.textContent).not.toContain("degraded");
    expect(overview.textContent).toContain("41 retained failed");
    expect(overview.querySelectorAll('[data-queue-failure-age="historical"]')).toHaveLength(2);
    expect(overview.textContent).toContain("historical, not a current outage");
    // The rule the page applies is written on the page.
    expect(screen.getByTestId("queue-measurement").textContent).toContain("destruction (purge) jobs can never be replayed");
  });

  it("a failure in the last hour reads Degraded and says so", async () => {
    const recent = new Date(Date.parse(ISO) - 5 * 60 * 1000).toISOString();
    getReply = queuesReplies(
      queueRows([{ name: "report", facts: facts({ failed: 1, oldestFailureAtUtc: recent, newestFailureAtUtc: recent }) }]),
    );
    await mount(<QueuesPage />);
    expect(screen.getByTestId("queue-measurement-state").textContent).toBe("Degraded");
    const overview = screen.getByTestId("queue-overview");
    expect(overview.textContent).toContain("Degraded");
    expect(overview.querySelectorAll('[data-queue-failure-age="recent"]')).toHaveLength(1);
    expect(overview.textContent).toContain("within the last hour");
  });

  it("an unreachable queue prints no counts, and earlier values appear only as last known", async () => {
    const good = queueRows([{ name: "report", facts: facts({ waiting: 7 }) }]);
    getReply = queuesReplies(queueRows([{ name: "report", facts: facts({ reachable: false }) }]), {
      measuredAtUtc: "2026-12-05T11:00:00.000Z",
      fleet: classifyQueueFleet(good.map((q) => q.classification)),
    });
    await mount(<QueuesPage />);

    expect(screen.getByTestId("queue-measurement-state").textContent).toBe("Failed");
    // The one shared sentence, not a second way of writing the same counts.
    expect(screen.getByTestId("queue-measurement-reachability").textContent).toBe(
      "None of 1 queue answered (1 probed and did not answer)",
    );
    expect(screen.getByTestId("queue-measurement-backlog").textContent).toBe("Not known");
    expect(screen.getByTestId("queue-measurement-failures").textContent).toBe("Not known");
    const overview = screen.getByTestId("queue-overview");
    expect(overview.querySelector('[data-queue-counts="not-known"]')).not.toBeNull();
    expect(overview.textContent).not.toContain("0 waiting");
    expect(overview.textContent).not.toContain("0 failed");
    const lastKnown = screen.getByTestId("queue-measurement-last-known").textContent ?? "";
    expect(lastKnown).toContain("Last complete measurement");
    expect(lastKnown).toContain("7 jobs in backlog");
    expect(lastKnown).toContain("not the current state");
  });
});

// ===========================================================================
// OA-12 — one sentence for "how many queues answered", on all three pages
// ===========================================================================

describe("OA-12 — a paused backend reads the same on System health, Queues and Observability", () => {
  // 2 queues probed and unanswered, 11 not probed once the backend was found down.
  const pausedRows = () =>
    queueRows([
      ...Array.from({ length: 2 }, (_, i) => ({ name: `failed-${i}`, facts: facts({ reachable: false }) })),
      ...Array.from({ length: 11 }, (_, i) => ({ name: `unprobed-${i}`, facts: facts({ reachable: null }) })),
    ]);
  const SENTENCE = "None of 13 queues answered (2 probed and did not answer, 11 not probed after that)";
  const OLD = [/2 queues of 13 did not answer/, /13 of 13 queues did not answer/, /0 of 13 queues answered/, /· 11 not probed/];

  it("System health: the row, the Jobs pending reason and the queue facts all carry the one sentence", async () => {
    const rows = pausedRows();
    const fleet = classifyQueueFleet(rows.map((q) => q.classification));
    expect(fleet.summary.startsWith(`${SENTENCE}; `)).toBe(true);
    getReply = () =>
      platformHealth({
        services: [
          { key: "api", label: "API service", status: "healthy", semantic: "healthy", lastCheckedAtUtc: ISO },
          { key: "queues", label: "Job queues", status: "critical", semantic: "failed", lastCheckedAtUtc: ISO, detail: fleet.summary },
        ],
        now: {
          generatedAtUtc: ISO,
          activeSessions: { value: 3 },
          uploadsInProgress: { value: 0 },
          jobsPending: { value: null, reason: `${SENTENCE} at ${ISO}, so the backlog is not known.` },
          openIncidents: { value: 1 },
          recentLogins: { value: 1 },
          recentAuditEvents: { value: 2 },
          queueTelemetryAgeSeconds: { value: 12 },
        },
        queues: {
          measuredAtUtc: ISO,
          heldFromEarlierProbe: false,
          fleet,
          queues: rows.map((q) => ({ queueName: q.queueName, label: q.label, role: q.role, classification: q.classification })),
          lastKnown: null,
        },
      });
    await mount(<AdminPlatformHealthPage />);
    expect(screen.getByTestId("admin-platform-health-attention").textContent).toContain(SENTENCE);
    expect(screen.getByTestId("admin-platform-health-now").textContent).toContain(SENTENCE);
    expect(screen.getByTestId("admin-platform-health-queue-facts").textContent).toContain(SENTENCE);
    for (const old of OLD) expect(document.body.textContent ?? "", String(old)).not.toMatch(old);
  });

  it("Queues: the reachability line is the same sentence", async () => {
    getReply = queuesReplies(pausedRows());
    await mount(<QueuesPage />);
    expect(screen.getByTestId("queue-measurement-reachability").textContent).toBe(SENTENCE);
    for (const old of OLD) expect(screen.getByTestId("queue-measurement").textContent ?? "", String(old)).not.toMatch(old);
  });

  it("Observability: the posture line and the queue subsystem carry the same sentence", async () => {
    const rows = pausedRows();
    const fleet = classifyQueueFleet(rows.map((q) => q.classification));
    const base = observabilityReplies({ firing: [], counts: { total: 0, critical: 0, high: 0, warning: 0, rules: 0, evaluated: 0, notEvaluated: 0 }, rules: [], allEvaluatedAndQuiet: false, evaluatedAtUtc: ISO });
    getReply = (path: string) => {
      const reply = base(path) as Record<string, unknown>;
      if (!path.startsWith("/v1/admin/platform/health-snapshot")) return reply;
      const snap = reply as { queues: { state: string; reason: string }; queueFacts: unknown };
      snap.queues = { ...snap.queues, state: "CRITICAL", reason: fleet.summary };
      snap.queueFacts = { ...fleet, measuredAtUtc: ISO, heldFromEarlierProbe: false, lastKnownAtUtc: null };
      return snap;
    };
    await mount(<ObservabilityPage />);
    const factsLine = document.querySelector("[data-posture-queue-facts]")!.textContent ?? "";
    expect(factsLine).toContain(SENTENCE);
    expect(factsLine).toContain("processing not known");
    expect(factsLine).toContain("backlog not known");
    expect(summaryTile("queue health").textContent).toContain(SENTENCE);
    for (const old of OLD) expect(document.body.textContent ?? "", String(old)).not.toMatch(old);
  });
});
