/**
 * ADMIN CONTROL PLANE — customer-lifecycle, incident and support mutations,
 * driven for real.
 *
 * Mounts the REAL admin pages against contract-shaped fixtures and proves the
 * mutation machinery: every consequential control asks FIRST and names its
 * subject, cancel sends nothing, confirm sends exactly one request with the
 * exact method / path / body, success is announced only after the response
 * resolves (and the page re-reads the server rather than guessing), a failure
 * surfaces through the page's own failure path with no success indicator —
 * and the two incident actions that deliberately do NOT confirm (acknowledge,
 * assign) are pinned as fire-on-click with no dialog.
 *
 * Pages under proof:
 *   app/(app)/admin/provisioning/page.tsx
 *   app/(app)/admin/customers/[id]/page.tsx
 *   app/(app)/admin/operations/page.tsx
 *   app/(app)/admin/support-access/page.tsx
 *
 * Mutations under proof:
 *   "POST /v1/admin/enterprise/provision"
 *   "PATCH /v1/admin/orgs/:id/plan"
 *   "POST /v1/admin/orgs/:id/suspend"
 *   "POST /v1/admin/orgs/:id/resume"
 *   "POST /v1/admin/incidents/:id/acknowledge"
 *   "POST /v1/admin/incidents/:id/resolve"
 *   "POST /v1/admin/incidents/:id/assign"
 *   "POST /v1/support-access/requests"            (OA-13: ask the customer)
 *   "POST /v1/support-access/requests/:id/withdraw"
 *   "POST /v1/support-access/start"               (the emergency start only)
 *   "POST /v1/support-access/revoke"
 *   and the absence of any "POST /v1/support-access/enter" (OA-13)
 *   "POST /v1/break-glass/activate"
 *   "POST /v1/break-glass/revoke"
 */

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  act,
  cleanup,
  fireEvent,
} from "@testing-library/react";

// ---------------------------------------------------------------------------
// Seams
// ---------------------------------------------------------------------------

type Reply = unknown;

let requestLog: Array<{ path: string; method: string; body?: string }> = [];

let customerDetailReply: () => Reply = () => ({});
let suspendReply: () => Reply = () => ({ ok: true });
let resumeReply: () => Reply = () => ({ ok: true });
let provisionReply: () => Reply = () => ({});
let planReply: () => Reply = () => ({});
let incidentsReply: () => Reply = () => ({});
let incidentMutationReply: (path: string) => Reply = () => ({ ok: true });
const securityEventsReply: () => Reply = () => ({
  items: [],
  nextCursor: null,
  hasMore: false,
  severityBreakdown: { CRITICAL: 0, HIGH: 0, WARNING: 0, INFO: 0 },
  totalEvents: 0,
});
let supportGrantsReply: () => Reply = () => ({ grants: [] });
let emergencyGrantsReply: () => Reply = () => ({ grants: [] });
let supportMutationReply: (path: string) => Reply = () => ({ ok: true });

/**
 * A rejection shaped exactly like the one `apiFetch` throws: a real Error
 * carrying `statusCode`. Built by a function rather than a class so it is not
 * in the temporal dead zone when Vitest hoists the `vi.mock` factory.
 */
function apiFailure(statusCode: number): Error {
  const err = new Error("request failed") as Error & { statusCode: number };
  err.statusCode = statusCode;
  return err;
}

/** A reply the test resolves by hand, so "pending" is an observable state. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

vi.mock("../../lib/api", () => ({
  apiFetch: async (path: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    requestLog.push({ path, method, body: init?.body });
    const pick = (r: Reply) => {
      if (r instanceof Error) throw r;
      return r; // a Promise reply is awaited by the caller — the deferred seam
    };
    if (path.startsWith("/v1/admin/customers/")) return pick(customerDetailReply());
    if (/^\/v1\/admin\/orgs\/[^/?]+\/suspend$/.test(path)) return pick(suspendReply());
    if (/^\/v1\/admin\/orgs\/[^/?]+\/resume$/.test(path)) return pick(resumeReply());
    if (/^\/v1\/admin\/orgs\/[^/?]+\/plan$/.test(path)) return pick(planReply());
    if (path === "/v1/admin/enterprise/provision") return pick(provisionReply());
    if (path.startsWith("/v1/admin/incidents?")) return pick(incidentsReply());
    if (path.startsWith("/v1/admin/incidents/")) {
      return pick(incidentMutationReply(path));
    }
    if (path.startsWith("/v1/admin/security-events")) {
      return pick(securityEventsReply());
    }
    if (path.startsWith("/v1/support-access/grants")) {
      return pick(supportGrantsReply());
    }
    if (path.startsWith("/v1/break-glass/grants")) {
      return pick(emergencyGrantsReply());
    }
    if (
      path.startsWith("/v1/support-access/") ||
      path.startsWith("/v1/break-glass/")
    ) {
      return pick(supportMutationReply(path));
    }
    throw new Error(`unrouted request in test: ${method} ${path}`);
  },
  apiBaseUrl: () => "https://api.test.invalid",
  readApiToken: () => null,
  setApiToken: () => {},
  ApiError: class ApiError extends Error {},
}));

let replaced: string[] = [];
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: () => {},
    replace: (href: string) => {
      replaced.push(href);
    },
    back: () => {},
  }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/admin/operations",
  useParams: () => ({}),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const WS = "11111111-1111-4111-8111-111111111111";
const ME = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const COLLEAGUE = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";

// The pages under test read the workspace / platform context through these
// hooks; route-gate access resolution and envelope plumbing are not what this
// file proves, so the hooks answer directly. Every returned value is a STABLE
// singleton: the real hooks are referentially stable across renders, and a
// mock that minted fresh closures per render would refire every
// `useCallback`/`useEffect` chain built on them into an infinite load loop.
vi.mock("../../lib/platform-context", () => {
  const guard = { stamp: () => 0, isStale: () => false };
  const context = {
    envelope: {
      user: { id: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa" },
    },
  };
  return {
    useTeamId: () => "11111111-1111-4111-8111-111111111111",
    useWorkspaceId: () => "11111111-1111-4111-8111-111111111111",
    useActiveWorkspaceId: () => "11111111-1111-4111-8111-111111111111",
    useTenantGuard: () => guard,
    usePlatformContext: () => context,
  };
});

vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

/**
 * Step-up is its own, separately-proven machinery. Here the challenge always
 * passes and the wrapped action runs with empty headers, so what remains under
 * proof is the ordering this file cares about: confirm BEFORE the step-up
 * action even starts. The mock covers the real module's full export surface
 * (useStepUpAction, StepUpModal, StepUpModalProvider).
 */
vi.mock("../../components/identity-security/StepUpModal", () => {
  // One stable control object — the real hook memoizes its return value.
  const control = {
    state: { kind: "idle" },
    runStepUpAction: async (
      fn: (headers?: Record<string, string>) => Promise<unknown>,
    ) => fn({}),
    cancel: () => {},
    closeIdle: () => {},
    startChallenge: async () => {},
    verifyAndRetry: async () => {},
  };
  return {
    useStepUpAction: () => control,
    StepUpModal: () => null,
    StepUpModalProvider: ({ children }: { children: React.ReactNode }) => (
      <>{children}</>
    ),
  };
});

/**
 * The customers [id] page reads its params with React 19's `use(promise)`;
 * the render harness resolves React 18.3, where `use` does not exist.
 * Polyfill ONLY the fulfilled-thenable fast path and keep everything else real.
 */
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const use =
    (actual.use as ((p: unknown) => unknown) | undefined) ??
    ((thenable: unknown) => {
      const t = thenable as { status?: string; value?: unknown };
      if (t && t.status === "fulfilled") return t.value;
      throw thenable;
    });
  const base = (actual.default ?? actual) as Record<string, unknown>;
  return { ...actual, use, default: { ...base, use } };
});

import { ToastProvider } from "../../components/ui";
import { ConfirmActionProvider } from "../../components/ui/ConfirmActionModal";
import AdminProvisioningPage from "../../app/(app)/admin/provisioning/page";
import AdminOrganizationDetailPage from "../../app/(app)/admin/customers/[id]/page";
import AdminOperationsPage from "../../app/(app)/admin/operations/page";
import SupportAccessPage from "../../app/(app)/admin/support-access/page";

// ---------------------------------------------------------------------------
// Fixtures — minimal but shaped by the pages' own contracts
// ---------------------------------------------------------------------------

const ORG = "33333333-cccc-4ccc-8ccc-333333333333";
const INC_OPEN = "44444444-dddd-4ddd-8ddd-444444444444";
const INC_OWNED = "55555555-eeee-4eee-8eee-555555555555";
const GRANT = "66666666-ffff-4fff-8fff-666666666666";
const EMERGENCY = "77777777-aaaa-4aaa-8aaa-777777777777";

function customerDetail(over: { status?: string } = {}) {
  return {
    lifecycle: { stage: "ACTIVE", reasons: [] },
    customerSuccess: {
      firstEvidenceAt: null,
      firstReportAt: null,
      firstPackageAt: null,
      lastActivityAt: null,
      lastLoginAt: null,
      ssoConfigured: false,
      scimConfigured: false,
      domainVerified: false,
      openIncidents: 0,
      billingIssues: { pastDueWorkspaces: 0, failedPayments: 0 },
      riskStatus: null,
      onboardingCompletion: null,
      accountManager: null,
      supportContact: null,
      renewalDate: null,
      supportTickets: null,
      notModelled: [],
    },
    workspaces: [],
    enterpriseContract: null,
    overview: {
      id: ORG,
      name: "Northgate Insurance",
      legalName: null,
      status: over.status ?? "ACTIVE",
      plan: "ENTERPRISE",
      enterprise: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      onboardingStatus: "HEALTHY" as const,
      setupCompletion: {
        hasWorkspace: true,
        hasOwner: true,
        hasVerifiedDomain: false,
      },
      owner: null,
      admins: [],
      workspaces: [],
      seats: { included: 25, used: 3, overSeatWorkspaceCount: 0 },
    },
    identity: {
      sso: { configured: false, overallHealth: null, connections: [] },
      scim: { enabled: false, activeTokenCount: 0, lastSyncAt: null },
      domains: { verified: [], pending: [] },
    },
    evidence: {
      evidenceCount: 0,
      failedEvidenceCount: null,
      reportCount: null,
      verificationPackageCount: null,
    },
    governance: {
      activeLegalHolds: null,
      activeRetentionPolicies: null,
      pendingDestructionRequests: null,
    },
    billing: {
      billingOwner: null,
      activeSubscriptions: 0,
      failedPayments: 0,
      planCounts: {},
      statusCounts: {},
    },
    activity: { recentEvents: [], provisioningHistory: [] },
  };
}

function incidentRow(over: Record<string, unknown> = {}) {
  return {
    id: INC_OPEN,
    teamId: WS,
    scope: "WORKSPACE",
    category: "REPORT",
    severity: "CRITICAL",
    status: "OPEN",
    title: "Report generation failed",
    safeSummary: "The report pipeline did not produce a document.",
    occurrenceCount: 3,
    firstSeenAtUtc: "2026-08-30T09:00:00.000Z",
    lastSeenAtUtc: "2026-08-30T11:00:00.000Z",
    acknowledgedAtUtc: null,
    resolvedAtUtc: null,
    assignedOperatorUserId: null,
    runbookSlug: null,
    affected: {
      workspaceId: WS,
      workspaceName: "Northgate Claims",
      workspaceKind: "ORGANIZATION",
      workspaceLifecycle: "LIVE" as const,
      customer: { id: ORG, name: "Northgate Insurance" },
    },
    ...over,
  };
}

function incidentsResponse(items: ReturnType<typeof incidentRow>[]) {
  return {
    items,
    severityBreakdown: { CRITICAL: 1, HIGH: 1, WARNING: 0, INFO: 0 },
    statusBreakdown: { OPEN: 1, ACKNOWLEDGED: 1 },
    unresolvedCount: items.length,
    totalIncidents: items.length,
  };
}

const TWO_INCIDENTS = [
  incidentRow(),
  incidentRow({
    id: INC_OWNED,
    status: "ACKNOWLEDGED",
    severity: "HIGH",
    title: "Trusted timestamp failed",
    assignedOperatorUserId: COLLEAGUE,
  }),
];

function supportGrant(over: Record<string, unknown> = {}) {
  return {
    id: GRANT,
    supportUserId: ME,
    organizationId: ORG,
    teamId: null,
    reason: "Investigate a broken evidence export",
    accessLevel: "READ_ONLY",
    status: "ACTIVE",
    approvedByUserId: null,
    startedAtUtc: "2026-09-01T08:00:00.000Z",
    expiresAtUtc: "2026-09-04T08:00:00.000Z",
    revokedAtUtc: null,
    expired: false,
    ...over,
  };
}

function emergencyGrant(over: Record<string, unknown> = {}) {
  return {
    id: EMERGENCY,
    organizationId: ORG,
    emergencyUserId: COLLEAGUE,
    grantedRole: "EMERGENCY_READ_ONLY",
    reason: "Ransomware containment",
    status: "ACTIVE",
    requestedByUserId: ME,
    stepUpProofRecorded: true,
    startedAtUtc: "2026-09-01T08:00:00.000Z",
    expiresAtUtc: "2026-09-02T08:00:00.000Z",
    revokedAtUtc: null,
    revokedByUserId: null,
    expired: false,
    ...over,
  };
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

const q = (sel: string) => document.querySelector(sel);
const qa = (sel: string) => Array.from(document.querySelectorAll(sel));

const successToasts = () =>
  qa('[data-proovra-toast][data-severity="success"]');
const errorToasts = () => qa('[data-proovra-toast][data-severity="error"]');
const toastText = () =>
  qa("[data-proovra-toast]")
    .map((t) => t.textContent ?? "")
    .join(" | ");

const gets = () => requestLog.filter((r) => r.method === "GET");
const posts = () => requestLog.filter((r) => r.method === "POST");
const patches = () => requestLog.filter((r) => r.method === "PATCH");
const writes = () => requestLog.filter((r) => r.method !== "GET");

const dialog = (testId: string) =>
  q(`[data-confirm-action-modal="${testId}"]`) as HTMLElement | null;

async function click(el: Element | null) {
  expect(el, "expected the control to exist").not.toBeNull();
  await act(async () => {
    fireEvent.click(el as HTMLElement);
  });
  await settle();
}

async function confirmDialog(testId: string) {
  const d = dialog(testId);
  expect(d, `dialog ${testId} should be open`).not.toBeNull();
  await click(d!.querySelector("[data-confirm-action-submit]"));
}

async function cancelDialog(testId: string) {
  const d = dialog(testId);
  expect(d, `dialog ${testId} should be open`).not.toBeNull();
  await click(d!.querySelector("[data-confirm-action-cancel]"));
}

async function type(el: Element | null, value: string) {
  expect(el, "expected the input to exist").not.toBeNull();
  await act(async () => {
    fireEvent.change(el as HTMLElement, { target: { value } });
  });
}

/** React 19 `use(params)` reads a fulfilled thenable synchronously. */
function resolvedParams<T extends object>(value: T): Promise<T> {
  const p = Promise.resolve(value) as Promise<T> & {
    status?: string;
    value?: T;
  };
  p.status = "fulfilled";
  p.value = value;
  return p;
}

function mountWithProviders(node: React.ReactElement) {
  cleanup();
  return render(
    <ToastProvider>
      <ConfirmActionProvider>{node}</ConfirmActionProvider>
    </ToastProvider>,
  );
}

async function mountProvisioning() {
  mountWithProviders(<AdminProvisioningPage />);
  await settle();
}

async function mountCustomer(id = ORG) {
  mountWithProviders(
    <AdminOrganizationDetailPage params={resolvedParams({ id })} />,
  );
  await settle();
}

async function mountOperations() {
  mountWithProviders(<AdminOperationsPage />);
  await settle();
}

async function mountSupportAccess() {
  mountWithProviders(<SupportAccessPage />);
  await settle();
}

beforeEach(() => {
  requestLog = [];
  replaced = [];
  customerDetailReply = () => customerDetail();
  suspendReply = () => ({ ok: true });
  resumeReply = () => ({ ok: true });
  provisionReply = () => ({
    organizationId: ORG,
    ownerInviteToken: "token-once",
    inviteUrl: "/org-invites/token-once/accept",
    provisioned: false,
    pendingOwner: true,
  });
  planReply = () => ({
    organizationId: ORG,
    plan: "ENTERPRISE",
    seats: 25,
    workspacesUpdated: 2,
  });
  incidentsReply = () => incidentsResponse(TWO_INCIDENTS);
  incidentMutationReply = () => ({ ok: true });
  supportGrantsReply = () => ({ grants: [supportGrant()], total: 1, limit: 50 });
  emergencyGrantsReply = () => ({ grants: [emergencyGrant()] });
  supportMutationReply = () => ({ ok: true });
});

// ===========================================================================
// POST /v1/admin/enterprise/provision — provisioning page
// ===========================================================================

describe("Provisioning — POST /v1/admin/enterprise/provision", () => {
  async function fillProvisionForm() {
    await mountProvisioning();
    await type(q('[data-testid="provision-org-name"]'), "Acme Corporation");
    await type(q('[data-testid="provision-owner-email"]'), "owner@acme.com");
    await type(q('[data-testid="provision-seats"]'), "25");
  }

  it("asks BEFORE the step-up action starts, naming the organization and the owner", async () => {
    await fillProvisionForm();
    await click(q('[data-testid="provision-submit"]'));

    const d = dialog("provisioning-provision");
    expect(d).not.toBeNull();
    expect(d!.getAttribute("role")).toBe("dialog");
    expect(d!.textContent).toContain("Acme Corporation");
    expect(d!.textContent).toContain("owner@acme.com");
    // The confirmation comes before the step-up action even begins: nothing
    // has been sent anywhere.
    expect(writes()).toHaveLength(0);
  });

  it("cancel provisions nothing", async () => {
    await fillProvisionForm();
    await click(q('[data-testid="provision-submit"]'));
    await cancelDialog("provisioning-provision");
    expect(writes()).toHaveLength(0);
    expect(q('[data-testid="provision-success-created"]')).toBeNull();
  });

  it("confirm sends exactly ONE POST with the idempotent provision body", async () => {
    await fillProvisionForm();
    await click(q('[data-testid="provision-submit"]'));
    await confirmDialog("provisioning-provision");

    expect(writes()).toHaveLength(1);
    expect(posts()).toHaveLength(1);
    expect(posts()[0].path).toBe("/v1/admin/enterprise/provision");
    expect(JSON.parse(posts()[0].body as string)).toEqual({
      idempotencyKey: expect.any(String),
      teamId: WS,
      organizationName: "Acme Corporation",
      ownerEmail: "owner@acme.com",
      seats: 25,
    });
  });

  it("success is announced only after the server resolves — noOptimisticSuccess", async () => {
    const gate = deferred<unknown>();
    provisionReply = () => gate.promise;
    await fillProvisionForm();
    await click(q('[data-testid="provision-submit"]'));
    await confirmDialog("provisioning-provision");

    expect(posts()).toHaveLength(1);
    expect(successToasts()).toHaveLength(0);
    expect(q('[data-testid="provision-success-pending"]')).toBeNull();

    gate.resolve({
      organizationId: ORG,
      ownerInviteToken: "token-once",
      inviteUrl: "/org-invites/token-once/accept",
      provisioned: false,
      pendingOwner: true,
    });
    await settle();

    expect(toastText()).toContain("Owner invited");
    expect(q('[data-testid="provision-success-pending"]')).not.toBeNull();
    // The server's own organizationId flows into the downstream grant panel.
    expect(
      (q('[data-testid="grant-org-id"]') as HTMLInputElement).value,
    ).toBe(ORG);
  });

  it("a 500 surfaces the failure path and claims no success", async () => {
    provisionReply = () => apiFailure(500);
    await fillProvisionForm();
    await click(q('[data-testid="provision-submit"]'));
    await confirmDialog("provisioning-provision");

    expect(q('[data-testid="provision-error"]')).not.toBeNull();
    expect(errorToasts().length).toBeGreaterThan(0);
    expect(successToasts()).toHaveLength(0);
    expect(q('[data-testid="provision-success-created"]')).toBeNull();
    expect(q('[data-testid="provision-success-pending"]')).toBeNull();
    expect(document.body.textContent).not.toContain("request failed");
  });
});

// ===========================================================================
// PATCH /v1/admin/orgs/:id/plan — provisioning page, grant panel
// ===========================================================================

describe("Provisioning — PATCH /v1/admin/orgs/:id/plan", () => {
  async function fillGrantForm() {
    await mountProvisioning();
    await type(q('[data-testid="grant-org-id"]'), ORG);
  }

  it("asks first, naming the organization the plan lands on, before any request", async () => {
    await fillGrantForm();
    await click(q('[data-testid="grant-submit"]'));

    const d = dialog("provisioning-grant-plan");
    expect(d).not.toBeNull();
    expect(d!.textContent).toContain(ORG);
    expect(d!.textContent).toContain("ENTERPRISE");
    expect(writes()).toHaveLength(0);
  });

  it("cancel grants nothing", async () => {
    await fillGrantForm();
    await click(q('[data-testid="grant-submit"]'));
    await cancelDialog("provisioning-grant-plan");
    expect(writes()).toHaveLength(0);
  });

  it("confirm PATCHes once with { teamId, plan }, and success waits for the server", async () => {
    const gate = deferred<unknown>();
    planReply = () => gate.promise;
    await fillGrantForm();
    await click(q('[data-testid="grant-submit"]'));
    await confirmDialog("provisioning-grant-plan");

    expect(writes()).toHaveLength(1);
    expect(patches()).toHaveLength(1);
    expect(patches()[0].path).toBe(`/v1/admin/orgs/${ORG}/plan`);
    expect(JSON.parse(patches()[0].body as string)).toEqual({
      teamId: WS,
      plan: "ENTERPRISE",
    });
    expect(successToasts()).toHaveLength(0);
    expect(q('[data-testid="grant-success"]')).toBeNull();

    gate.resolve({
      organizationId: ORG,
      plan: "ENTERPRISE",
      seats: 25,
      workspacesUpdated: 2,
    });
    await settle();

    expect(toastText()).toContain("ENTERPRISE plan granted.");
    expect(q('[data-testid="grant-success"]')).not.toBeNull();
  });

  it("a 500 keeps the failure path — error box, no success box", async () => {
    planReply = () => apiFailure(500);
    await fillGrantForm();
    await click(q('[data-testid="grant-submit"]'));
    await confirmDialog("provisioning-grant-plan");

    expect(q('[data-testid="grant-error"]')).not.toBeNull();
    expect(q('[data-testid="grant-success"]')).toBeNull();
    expect(successToasts()).toHaveLength(0);
  });
});

// ===========================================================================
// POST /v1/admin/orgs/:id/suspend and /resume — customers/[id]
// ===========================================================================

/**
 * OA-40 (owner decision 2E) — both legs REQUIRE a reason and a customer-safe
 * category. The reason goes to the platform audit trail only; the dialog says
 * so and no longer repeats the operator's note back.
 */
async function chooseLifecycleCategory(value: string) {
  await click(q('[data-testid="customer-lifecycle-category"]'));
  await click(document.querySelector(`[role="option"][data-value="${value}"]`));
}
const LIFECYCLE_NOTE = "Fraud investigation, ticket SEC-88";

describe("Customer detail — POST /v1/admin/orgs/:id/suspend", () => {
  it("without a reason or a category nothing opens and nothing is sent; the field says what is missing", async () => {
    await mountCustomer();
    await click(q('[data-testid="customer-suspend"]'));
    expect(dialog("customer-suspend")).toBeNull();
    expect(writes()).toHaveLength(0);
    expect(toastText()).toContain("Give a reason of at least 10 characters");

    await type(q('[data-testid="customer-suspend-reason"]'), LIFECYCLE_NOTE);
    await click(q('[data-testid="customer-suspend"]'));
    expect(dialog("customer-suspend")).toBeNull();
    expect(writes()).toHaveLength(0);
    expect(toastText()).toContain("Choose a reason category");
  });

  it("asks first with a typed-confirm gate, naming the organization and who is told what, before any request", async () => {
    await mountCustomer();
    await type(q('[data-testid="customer-suspend-reason"]'), LIFECYCLE_NOTE);
    await chooseLifecycleCategory("SECURITY");
    await click(q('[data-testid="customer-suspend"]'));

    const d = dialog("customer-suspend");
    expect(d).not.toBeNull();
    expect(d!.getAttribute("data-confirm-action-tone")).toBe("danger");
    expect(d!.textContent).toContain("Northgate Insurance");
    // The note is for the platform trail; the customer hears the category.
    expect(d!.textContent).toContain("platform audit trail only");
    expect(d!.textContent).toContain("never your note");
    expect(d!.textContent).not.toContain("SEC-88");
    expect(writes()).toHaveLength(0);

    // The typed-confirm gate: the submit stays disabled until the operator
    // types SUSPEND exactly.
    const submit = d!.querySelector(
      "[data-confirm-action-submit]",
    ) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await type(d!.querySelector("[data-confirm-action-typed-input]"), "SUSPEND");
    expect(
      (d!.querySelector("[data-confirm-action-submit]") as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    // Still nothing sent — the gate opening is not the action running.
    expect(writes()).toHaveLength(0);
  });

  it("cancel suspends nothing", async () => {
    await mountCustomer();
    await type(q('[data-testid="customer-suspend-reason"]'), LIFECYCLE_NOTE);
    await chooseLifecycleCategory("SECURITY");
    await click(q('[data-testid="customer-suspend"]'));
    await cancelDialog("customer-suspend");
    expect(writes()).toHaveLength(0);
  });

  it("confirm posts once with { teamId, reason, reasonCategory }, re-reads, then announces with the notice's outcome", async () => {
    const gate = deferred<unknown>();
    suspendReply = () => gate.promise;
    await mountCustomer();
    const readsBefore = gets().length;

    await type(q('[data-testid="customer-suspend-reason"]'), LIFECYCLE_NOTE);
    await chooseLifecycleCategory("SECURITY");
    await click(q('[data-testid="customer-suspend"]'));
    const d = dialog("customer-suspend")!;
    await type(d.querySelector("[data-confirm-action-typed-input]"), "SUSPEND");
    await confirmDialog("customer-suspend");

    expect(writes()).toHaveLength(1);
    expect(posts()[0].path).toBe(`/v1/admin/orgs/${ORG}/suspend`);
    expect(JSON.parse(posts()[0].body as string)).toEqual({
      teamId: WS,
      reason: LIFECYCLE_NOTE,
      reasonCategory: "SECURITY",
    });
    // In flight: no success claim, no premature re-read.
    expect(successToasts()).toHaveLength(0);
    expect(gets().length).toBe(readsBefore);

    customerDetailReply = () => customerDetail({ status: "SUSPENDED" });
    gate.resolve({
      organizationId: ORG,
      customerNotification: { state: "sent", recipients: 2, sent: 2, queued: 0, failed: 0 },
    });
    await settle();

    // refreshFromServer — the badge and the button flip from the server's row.
    expect(gets().length).toBeGreaterThan(readsBefore);
    expect(toastText()).toContain("Organization suspended.");
    expect(toastText()).toContain("Customer notice sent to 2 owners or administrators.");
    expect(q('[data-testid="customer-resume"]')).not.toBeNull();
    expect(q('[data-testid="customer-suspend"]')).toBeNull();
  });

  it("a notice that could not be sent is said plainly, and the suspension is still reported as done", async () => {
    suspendReply = () => ({
      organizationId: ORG,
      customerNotification: { state: "failed", recipients: 1, sent: 0, queued: 0, failed: 1 },
    });
    await mountCustomer();
    await type(q('[data-testid="customer-suspend-reason"]'), LIFECYCLE_NOTE);
    await chooseLifecycleCategory("BILLING");
    await click(q('[data-testid="customer-suspend"]'));
    const d = dialog("customer-suspend")!;
    await type(d.querySelector("[data-confirm-action-typed-input]"), "SUSPEND");
    customerDetailReply = () => customerDetail({ status: "SUSPENDED" });
    await confirmDialog("customer-suspend");

    expect(toastText()).toContain("Organization suspended.");
    expect(toastText()).toContain("The customer notice could not be sent. The change stands; contact the customer directly.");
    // Never announced as a clean success.
    expect(successToasts()).toHaveLength(0);
    expect(q('[data-testid="customer-resume"]')).not.toBeNull();
  });

  it("a 500 surfaces an error, claims no success, and leaves the customer ACTIVE", async () => {
    suspendReply = () => apiFailure(500);
    await mountCustomer();
    const readsBefore = gets().length;
    await type(q('[data-testid="customer-suspend-reason"]'), LIFECYCLE_NOTE);
    await chooseLifecycleCategory("SECURITY");
    await click(q('[data-testid="customer-suspend"]'));
    const d = dialog("customer-suspend")!;
    await type(d.querySelector("[data-confirm-action-typed-input]"), "SUSPEND");
    await confirmDialog("customer-suspend");

    expect(errorToasts().length).toBeGreaterThan(0);
    expect(successToasts()).toHaveLength(0);
    // failureLeavesStateCorrect — still the suspend affordance, no resume.
    expect(q('[data-testid="customer-suspend"]')).not.toBeNull();
    expect(q('[data-testid="customer-resume"]')).toBeNull();
    expect(gets().length).toBe(readsBefore);
    expect(document.body.textContent).not.toContain("request failed");
    // What was typed is kept for another attempt.
    expect((q('[data-testid="customer-suspend-reason"]') as HTMLInputElement).value).toBe(LIFECYCLE_NOTE);
  });
});

describe("Customer detail — POST /v1/admin/orgs/:id/resume", () => {
  it("a SUSPENDED customer offers Resume; it needs a reason and a category too, then posts them once and re-reads", async () => {
    customerDetailReply = () => customerDetail({ status: "SUSPENDED" });
    await mountCustomer();
    expect(q('[data-testid="customer-suspend"]')).toBeNull();

    // No reason: nothing opens, nothing is sent.
    await click(q('[data-testid="customer-resume"]'));
    expect(dialog("customer-resume")).toBeNull();
    expect(writes()).toHaveLength(0);

    await type(q('[data-testid="customer-suspend-reason"]'), "Invoice settled, ticket BIL-12");
    await chooseLifecycleCategory("BILLING");
    await click(q('[data-testid="customer-resume"]'));
    const d = dialog("customer-resume");
    expect(d).not.toBeNull();
    expect(d!.textContent).toContain("Northgate Insurance");
    // Resume is deliberately NOT typed-confirm gated.
    expect(d!.querySelector("[data-confirm-action-typed-input]")).toBeNull();
    expect(writes()).toHaveLength(0);

    const readsBefore = gets().length;
    customerDetailReply = () => customerDetail({ status: "ACTIVE" });
    resumeReply = () => ({
      organizationId: ORG,
      customerNotification: { state: "queued", recipients: 1, sent: 0, queued: 1, failed: 0 },
    });
    await confirmDialog("customer-resume");

    expect(writes()).toHaveLength(1);
    expect(posts()[0].path).toBe(`/v1/admin/orgs/${ORG}/resume`);
    expect(JSON.parse(posts()[0].body as string)).toEqual({
      teamId: WS,
      reason: "Invoice settled, ticket BIL-12",
      reasonCategory: "BILLING",
    });
    expect(gets().length).toBeGreaterThan(readsBefore);
    expect(toastText()).toContain("Organization resumed.");
    expect(toastText()).toContain("Customer notice queued for 1 owner or administrator");
    expect(q('[data-testid="customer-suspend"]')).not.toBeNull();
  });

  it("cancel resumes nothing", async () => {
    customerDetailReply = () => customerDetail({ status: "SUSPENDED" });
    await mountCustomer();
    await type(q('[data-testid="customer-suspend-reason"]'), "Invoice settled, ticket BIL-12");
    await chooseLifecycleCategory("BILLING");
    await click(q('[data-testid="customer-resume"]'));
    await cancelDialog("customer-resume");
    expect(writes()).toHaveLength(0);
    expect(q('[data-testid="customer-resume"]')).not.toBeNull();
  });
});

// ===========================================================================
// POST /v1/admin/incidents/:id/{acknowledge,resolve,assign} — operations
// ===========================================================================

describe("Operations — incident actions", () => {
  it("acknowledge deliberately does NOT confirm: the click fires the request with no dialog", async () => {
    await mountOperations();
    await click(
      screen.getByRole("button", {
        name: 'Acknowledge "Report generation failed"',
      }),
    );

    // POST /v1/admin/incidents/:id/acknowledge — no dialog ever appeared.
    expect(q('[role="dialog"]')).toBeNull();
    expect(posts()).toHaveLength(1);
    expect(posts()[0].path).toBe(`/v1/admin/incidents/${INC_OPEN}/acknowledge`);
    expect(JSON.parse(posts()[0].body as string)).toEqual({});
    expect(toastText()).toContain("Incident acknowledged.");
  });

  it("assign-to-me deliberately does NOT confirm, and posts the caller's own id", async () => {
    await mountOperations();
    await click(
      screen.getByRole("button", {
        name: 'Assign to me: "Report generation failed"',
      }),
    );

    // POST /v1/admin/incidents/:id/assign — no dialog ever appeared.
    expect(q('[role="dialog"]')).toBeNull();
    expect(posts()).toHaveLength(1);
    expect(posts()[0].path).toBe(`/v1/admin/incidents/${INC_OPEN}/assign`);
    expect(JSON.parse(posts()[0].body as string)).toEqual({
      assigneeUserId: ME,
    });
    expect(toastText()).toContain("Incident assigned to you.");
  });

  it("unassign posts null — the same route, one transition, no dialog", async () => {
    await mountOperations();
    await click(
      screen.getByRole("button", {
        name: 'Unassign: "Trusted timestamp failed"',
      }),
    );

    expect(q('[role="dialog"]')).toBeNull();
    expect(posts()).toHaveLength(1);
    expect(posts()[0].path).toBe(`/v1/admin/incidents/${INC_OWNED}/assign`);
    expect(JSON.parse(posts()[0].body as string)).toEqual({
      assigneeUserId: null,
    });
    expect(toastText()).toContain("Incident returned to the unassigned queue.");
  });

  it("resolve DOES confirm first, naming the condition and its workspace, with nothing sent", async () => {
    await mountOperations();
    const resolveButtons = screen.getAllByRole("button", { name: "Resolve" });
    await click(resolveButtons[0]);

    const d = dialog("confirm-action-modal");
    expect(d).not.toBeNull();
    expect(d!.textContent).toContain("Report generation failed");
    expect(d!.textContent).toContain("Northgate Claims");
    expect(writes()).toHaveLength(0);
  });

  it("cancel resolves nothing", async () => {
    await mountOperations();
    await click(screen.getAllByRole("button", { name: "Resolve" })[0]);
    await cancelDialog("confirm-action-modal");
    expect(writes()).toHaveLength(0);
  });

  it("confirm posts once to /resolve, re-reads the feed, then announces", async () => {
    const gate = deferred<unknown>();
    incidentMutationReply = () => gate.promise;
    await mountOperations();
    const feedReadsBefore = gets().filter((r) =>
      r.path.startsWith("/v1/admin/incidents?"),
    ).length;

    await click(screen.getAllByRole("button", { name: "Resolve" })[0]);
    await confirmDialog("confirm-action-modal");

    expect(writes()).toHaveLength(1);
    expect(posts()[0].path).toBe(`/v1/admin/incidents/${INC_OPEN}/resolve`);
    expect(JSON.parse(posts()[0].body as string)).toEqual({});
    expect(successToasts()).toHaveLength(0);

    gate.resolve({ ok: true });
    await settle();

    expect(toastText()).toContain("Incident resolved.");
    const feedReadsAfter = gets().filter((r) =>
      r.path.startsWith("/v1/admin/incidents?"),
    ).length;
    expect(feedReadsAfter).toBeGreaterThan(feedReadsBefore);
  });

  it("a refused resolve surfaces as a refusal, with no success indicator", async () => {
    incidentMutationReply = () => apiFailure(500);
    await mountOperations();
    await click(screen.getAllByRole("button", { name: "Resolve" })[0]);
    await confirmDialog("confirm-action-modal");

    expect(errorToasts().length).toBeGreaterThan(0);
    expect(successToasts()).toHaveLength(0);
    expect(toastText()).not.toContain("Incident resolved.");
    expect(document.body.textContent).not.toContain("request failed");
  });

  it("a failed acknowledge changes nothing and claims nothing", async () => {
    incidentMutationReply = () => apiFailure(500);
    await mountOperations();
    const feedReadsBefore = gets().filter((r) =>
      r.path.startsWith("/v1/admin/incidents?"),
    ).length;
    await click(
      screen.getByRole("button", {
        name: 'Acknowledge "Report generation failed"',
      }),
    );

    expect(errorToasts().length).toBeGreaterThan(0);
    expect(successToasts()).toHaveLength(0);
    // No re-read on failure — the queue keeps the rows the last read returned.
    expect(
      gets().filter((r) => r.path.startsWith("/v1/admin/incidents?")).length,
    ).toBe(feedReadsBefore);
    expect(
      screen.getByRole("button", {
        name: 'Acknowledge "Report generation failed"',
      }),
    ).toBeTruthy();
  });
});

// ===========================================================================
// POST /v1/support-access/{requests,start,revoke} — support-access
// ===========================================================================

describe("Support access — POST /v1/support-access/requests (OA-13)", () => {
  /**
   * OA-13 — the customer's approval is the customer's. The console used to take
   * the user id of a customer administrator, typed by the operator, and send it
   * as `approvedByUserId`. It now sends a REQUEST — customer, scope, reason and
   * duration — and has no field in which an approver could be named.
   */
  const WORKSPACE = "88888888-bbbb-4bbb-8bbb-888888888888";

  async function fillRequestForm(opts: { workspace?: boolean } = {}) {
    await mountSupportAccess();
    await type(q('[data-testid="mint-organization-id"]'), ORG);
    await type(
      q('[data-testid="mint-reason"]'),
      "Customer export incident 4821",
    );
    if (opts.workspace) {
      await type(q('[data-testid="request-workspace-id"]'), WORKSPACE);
    }
  }
  const sendButton = () =>
    screen.getByRole("button", { name: "Send request to the customer" });

  it("has no field in which staff could name the customer's approver", async () => {
    await mountSupportAccess();
    expect(q('[data-testid="mint-approver-user-id"]')).toBeNull();
    expect(document.body.textContent).not.toContain("Customer approver (user ID");
    expect(screen.queryByRole("button", { name: "Create support grant" })).toBeNull();
  });

  it("asks first, before any request; cancel sends nothing", async () => {
    await fillRequestForm();
    await click(sendButton());

    const d = dialog("support-access-request");
    expect(d).not.toBeNull();
    expect(d!.textContent).toContain("Nothing is disclosed to you until one of them approves");
    expect(writes()).toHaveLength(0);

    await cancelDialog("support-access-request");
    expect(writes()).toHaveLength(0);
    expect(q("[data-support-access-notice]")).toBeNull();
  });

  it("confirm posts the request once — customer, scope, reason, duration, and no approver — and the notice waits for the server", async () => {
    const gate = deferred<unknown>();
    supportMutationReply = () => gate.promise;
    await fillRequestForm();
    const grantReadsBefore = gets().filter((r) =>
      r.path.startsWith("/v1/support-access/grants"),
    ).length;

    await click(sendButton());
    await confirmDialog("support-access-request");

    expect(writes()).toHaveLength(1);
    expect(posts()[0].path).toBe("/v1/support-access/requests");
    const body = JSON.parse(posts()[0].body as string);
    expect(body).toEqual({
      teamId: WS,
      organizationId: ORG,
      scopeTeamId: null,
      reason: "Customer export incident 4821",
      durationMinutes: 60,
    });
    expect(body).not.toHaveProperty("approvedByUserId");
    expect(q("[data-support-access-notice]")).toBeNull();

    gate.resolve({
      request: supportGrant({ status: "PENDING", effectiveStatus: "PENDING" }),
      notification: { approvers: 2, enqueued: 2, failed: false },
    });
    await settle();

    const notice = q("[data-support-access-notice]")?.textContent ?? "";
    expect(notice).toContain("Request sent. It is waiting for the customer.");
    // W5 — an older API reports only what was queued; the copy claims no more.
    expect(notice).toContain("A notice was queued for 2 of 2 owners and administrators.");
    expect(notice).not.toContain("granted");
    // refreshFromServer — the table was re-read.
    expect(
      gets().filter((r) => r.path.startsWith("/v1/support-access/grants"))
        .length,
    ).toBeGreaterThan(grantReadsBefore);
  });

  it("a workspace narrows the request, and a notice that could not be written is said", async () => {
    supportMutationReply = () => ({
      request: supportGrant({ status: "PENDING", effectiveStatus: "PENDING" }),
      notification: { approvers: 1, enqueued: 0, failed: true },
    });
    await fillRequestForm({ workspace: true });
    await click(sendButton());
    await confirmDialog("support-access-request");

    expect(JSON.parse(posts()[0].body as string).scopeTeamId).toBe(WORKSPACE);
    expect(q("[data-support-access-notice]")?.textContent).toContain(
      "The email notice to the customer could not be written.",
    );
  });

  it("says which field is missing instead of offering the button", async () => {
    await mountSupportAccess();
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).toContain(
      "Enter the customer organization this access is over.",
    );
    await type(q('[data-testid="mint-organization-id"]'), ORG);
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).toContain(
      "The recorded reason needs at least 8 characters.",
    );
  });

  it("a 500 shows the mutation-failure card and no notice", async () => {
    supportMutationReply = () => apiFailure(500);
    await fillRequestForm();
    await click(sendButton());
    await confirmDialog("support-access-request");

    expect(q('[data-support-access-mutation-failure="error"]')).not.toBeNull();
    expect(q("[data-support-access-notice]")).toBeNull();
    expect(document.body.textContent).not.toContain("request failed");
  });

  it("a waiting request shows as waiting, never as approved, and can be withdrawn", async () => {
    supportGrantsReply = () => ({
      grants: [
        supportGrant({
          status: "PENDING",
          effectiveStatus: "PENDING",
          requestedAtUtc: "2026-09-01T08:00:00.000Z",
          requestedDurationSeconds: 3600,
          requestExpiresAtUtc: "2026-09-04T08:00:00.000Z",
          organizationName: "Northgate Insurance",
        }),
      ],
      total: 1,
      limit: 50,
    });
    const gate = deferred<unknown>();
    supportMutationReply = () => gate.promise;
    await mountSupportAccess();

    expect(q('[data-support-grant-status="PENDING"]')).not.toBeNull();
    expect(q('[data-support-grant-basis="none"]')?.textContent).toBe("Not approved yet");
    expect(document.body.textContent).toContain("1 hour requested");
    expect(document.body.textContent).toContain("Northgate Insurance");
    // A request is not access: nothing to revoke, nothing to enter.
    expect(q(`[data-support-access-revoke="${GRANT}"]`)).toBeNull();

    await click(q(`[data-support-access-withdraw="${GRANT}"]`));
    const d = dialog("support-access-withdraw");
    expect(d).not.toBeNull();
    expect(d!.textContent).toContain("an approval is only ever of the exact request that was shown");
    expect(writes()).toHaveLength(0);
    await confirmDialog("support-access-withdraw");

    expect(writes()).toHaveLength(1);
    expect(posts()[0].path).toBe(`/v1/support-access/requests/${GRANT}/withdraw`);
    expect(q("[data-support-access-notice]")).toBeNull();
    gate.resolve({ request: supportGrant({ status: "WITHDRAWN", effectiveStatus: "WITHDRAWN" }) });
    await settle();
    expect(q("[data-support-access-notice]")?.textContent).toContain("Request withdrawn.");
  });

  it("the table says how each grant came to exist", async () => {
    supportGrantsReply = () => ({
      grants: [
        supportGrant({
          id: "a0000000-0000-4000-8000-000000000001",
          effectiveStatus: "ACTIVE",
          approvalBasis: "CUSTOMER_APPROVED",
          approvedByUserId: "99999999-9999-4999-8999-999999999999",
          approvedAtUtc: "2026-09-01T08:00:00.000Z",
          requestedAtUtc: "2026-09-01T07:00:00.000Z",
        }),
        supportGrant({
          id: "a0000000-0000-4000-8000-000000000002",
          effectiveStatus: "ACTIVE",
          approvalBasis: "EMERGENCY_NO_APPROVER",
          emergencyReason: "customer IdP outage",
        }),
        supportGrant({
          id: "a0000000-0000-4000-8000-000000000003",
          effectiveStatus: "ACTIVE",
          approvalBasis: null,
          approvedByUserId: "99999999-9999-4999-8999-999999999999",
        }),
        supportGrant({
          id: "a0000000-0000-4000-8000-000000000004",
          status: "DENIED",
          effectiveStatus: "DENIED",
          requestedAtUtc: "2026-09-01T07:00:00.000Z",
          requestedDurationSeconds: 1800,
        }),
      ],
      total: 4,
      limit: 50,
    });
    await mountSupportAccess();

    expect(q('[data-support-grant-basis="CUSTOMER_APPROVED"]')?.textContent).toContain(
      "Approved by the customer",
    );
    expect(q('[data-support-grant-basis="EMERGENCY_NO_APPROVER"]')?.textContent).toBe(
      "Emergency start, no customer approval",
    );
    expect(document.body.textContent).toContain("Recorded reason: customer IdP outage");
    const basisTexts = Array.from(
      document.querySelectorAll('[data-support-grant-basis="none"]'),
    ).map((n) => n.textContent);
    // A legacy approver was typed by staff: it is not shown as an approval.
    expect(basisTexts).toContain(
      "Recorded before customer approval existed: the approver was stated by staff",
    );
    expect(basisTexts).toContain("Denied by the customer");
    expect(document.body.textContent).toContain("never active");
  });
});

describe("Support access — the emergency start, POST /v1/support-access/start", () => {
  async function fillEmergencyForm() {
    await mountSupportAccess();
    await type(q('[data-testid="mint-organization-id"]'), ORG);
    await type(
      q('[data-testid="mint-reason"]'),
      "Customer export incident 4821",
    );
    await type(
      q('[data-testid="mint-approval-exception"]'),
      "customer IdP outage, no administrator contactable",
    );
  }
  const startButton = () =>
    screen.getByRole("button", { name: "Start emergency support access" });

  it("is its own, separately named action and refuses without its recorded reason", async () => {
    await mountSupportAccess();
    expect(q("[data-support-emergency-heading]")?.textContent).toBe(
      "Emergency start without customer approval",
    );
    await type(q('[data-testid="mint-organization-id"]'), ORG);
    await type(q('[data-testid="mint-reason"]'), "Customer export incident 4821");
    expect((startButton() as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).toContain(
      "State why no customer owner or administrator could be reached",
    );
  });

  it("asks first with the danger tone and says it is not an approval; cancel starts nothing", async () => {
    await fillEmergencyForm();
    await click(startButton());

    const d = dialog("support-access-start");
    expect(d).not.toBeNull();
    expect(d!.getAttribute("data-confirm-action-tone")).toBe("danger");
    expect(d!.textContent).toContain("never shown as approved by the customer");
    expect(writes()).toHaveLength(0);

    await cancelDialog("support-access-start");
    expect(writes()).toHaveLength(0);
  });

  it("confirm posts the reason and no approver, once, and announces it as an emergency start", async () => {
    supportMutationReply = () => ({
      grant: { id: GRANT, accessLevel: "READ_ONLY", approvalBasis: "EMERGENCY_NO_APPROVER" },
      // W5 — the delivery rows' own state after the inline send.
      notification: { approvers: 1, enqueued: 1, failed: false, sent: 1, retrying: 0, undeliverable: 0, switchedOff: 0 },
    });
    await fillEmergencyForm();
    await click(startButton());
    await confirmDialog("support-access-start");

    expect(writes()).toHaveLength(1);
    expect(posts()[0].path).toBe("/v1/support-access/start");
    const body = JSON.parse(posts()[0].body as string);
    expect(body).toEqual({
      teamId: WS,
      organizationId: ORG,
      scopeTeamId: null,
      reason: "Customer export incident 4821",
      customerApprovalUnavailableReason:
        "customer IdP outage, no administrator contactable",
      // W5 — the emergency window (default 2 hours) and no co-signature.
      durationMinutes: 120,
      escalationId: null,
    });
    expect(body).not.toHaveProperty("approvedByUserId");
    const notice = q("[data-support-access-notice]")?.textContent ?? "";
    expect(notice).toContain("Emergency support access started without customer approval.");
    expect(notice).toContain("Notices to 1 owner and administrator: 1 accepted by the email provider.");
    expect(notice).not.toMatch(/notified|informed/);
  });

  it("a 500 shows the mutation-failure card and no notice", async () => {
    supportMutationReply = () => apiFailure(500);
    await fillEmergencyForm();
    await click(startButton());
    await confirmDialog("support-access-start");

    expect(q('[data-support-access-mutation-failure="error"]')).not.toBeNull();
    expect(q("[data-support-access-notice]")).toBeNull();
  });
});

describe("Support access — a refusal that says why is shown as that reason (OA-13)", () => {
  /**
   * Found in the browser: the emergency start on a personal account is refused
   * 403 SUPPORT_ACCESS_ACCOUNT_HOLDER_APPROVAL_REQUIRED, and the page showed
   * "This surface requires platform-staff access" — to a platform administrator.
   */
  function refusal(statusCode: number, code?: string): Error {
    const err = new Error("request failed") as Error & { statusCode: number; code?: string };
    err.statusCode = statusCode;
    if (code) err.code = code;
    return err;
  }
  async function startEmergency() {
    await mountSupportAccess();
    await type(q('[data-testid="mint-organization-id"]'), ORG);
    await type(q('[data-testid="mint-reason"]'), "Customer export incident 4821");
    await type(q('[data-testid="mint-approval-exception"]'), "holder not reachable, synthetic");
    await click(screen.getByRole("button", { name: "Start emergency support access" }));
    await confirmDialog("support-access-start");
  }

  it("the emergency start on a personal account says the holder must allow it, not that the operator is not staff", async () => {
    supportMutationReply = () => refusal(403, "SUPPORT_ACCESS_ACCOUNT_HOLDER_APPROVAL_REQUIRED");
    await startEmergency();
    const card = q("[data-support-access-mutation-failure]");
    expect(card?.getAttribute("data-support-access-mutation-failure")).toBe("error");
    expect(card?.textContent).toContain("A personal account cannot be entered by the emergency start");
    expect(card?.textContent).not.toContain("requires platform-staff access");
    expect(q("[data-support-access-notice]")).toBeNull();
  });

  it("a second request for a scope that is already waiting says so", async () => {
    supportMutationReply = () => refusal(409, "SUPPORT_REQUEST_ALREADY_PENDING");
    await mountSupportAccess();
    await type(q('[data-testid="mint-organization-id"]'), ORG);
    await type(q('[data-testid="mint-reason"]'), "Customer export incident 4821");
    await click(screen.getByRole("button", { name: "Send request to the customer" }));
    await confirmDialog("support-access-request");
    expect(q("[data-support-access-mutation-failure]")?.textContent).toContain(
      "already waiting for the customer",
    );
  });

  it("control: a refusal with no reason of its own is still the staff gate", async () => {
    supportMutationReply = () => refusal(403);
    await startEmergency();
    const card = q("[data-support-access-mutation-failure]");
    expect(card?.getAttribute("data-support-access-mutation-failure")).toBe("denied");
    expect(card?.textContent).toContain("requires platform-staff access");
  });
});

describe("Support access — no \"Enter support context\" control (OA-13)", () => {
  /**
   * The Enter control minted a token that no request ever carried, under copy
   * saying later requests were scoped by it. It is gone; the page states what
   * a grant permits instead.
   */
  it("an active grant offers Revoke and nothing to enter, and no request goes to /enter", async () => {
    await mountSupportAccess();

    expect(q(`[data-support-access-revoke="${GRANT}"]`)).not.toBeNull();
    expect(q(`[data-support-access-enter="${GRANT}"]`)).toBeNull();
    expect(q("[data-support-access-enter]")).toBeNull();
    expect(q("[data-support-context-active]")).toBeNull();
    expect(q("[data-support-context-exit]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Enter" })).toBeNull();
    expect(document.body.textContent).not.toContain("Enter support context");
    expect(document.body.textContent).not.toContain("Not in support context");
    expect(requestLog.some((r) => r.path.includes("/v1/support-access/enter"))).toBe(false);
  });

  it("states what an active grant permits, and what it does not", async () => {
    await mountSupportAccess();
    const card = q("[data-support-grant-permits]");
    expect(card).not.toBeNull();
    const text = card!.textContent ?? "";
    expect(text).toContain("There is nothing to enter or switch on.");
    expect(text).toContain("See the titles of this customer's records");
    expect(text).toContain("See the email address of a record's owner");
    expect(text).toContain("Sign in as a customer user, join a workspace");
    expect(text).toContain("Open, download, change, share or delete a record");
  });
});

describe("Support access — POST /v1/support-access/revoke", () => {
  it("asks first with the danger tone; cancel revokes nothing", async () => {
    await mountSupportAccess();
    await click(q(`[data-support-access-revoke="${GRANT}"]`));

    const d = dialog("support-access-revoke");
    expect(d).not.toBeNull();
    expect(d!.getAttribute("data-confirm-action-tone")).toBe("danger");
    expect(writes()).toHaveLength(0);

    await cancelDialog("support-access-revoke");
    expect(writes()).toHaveLength(0);
  });

  it("confirm posts { teamId, grantId } once, re-reads the grants, then announces", async () => {
    const gate = deferred<unknown>();
    supportMutationReply = () => gate.promise;
    await mountSupportAccess();
    const grantReadsBefore = gets().filter((r) =>
      r.path.startsWith("/v1/support-access/grants"),
    ).length;

    await click(q(`[data-support-access-revoke="${GRANT}"]`));
    await confirmDialog("support-access-revoke");

    expect(writes()).toHaveLength(1);
    expect(posts()[0].path).toBe("/v1/support-access/revoke");
    expect(JSON.parse(posts()[0].body as string)).toEqual({
      teamId: WS,
      grantId: GRANT,
    });
    expect(q("[data-support-access-notice]")).toBeNull();

    supportGrantsReply = () => ({
      grants: [
        supportGrant({
          status: "REVOKED",
          revokedAtUtc: "2026-09-03T09:00:00.000Z",
        }),
      ],
      total: 1,
      limit: 50,
    });
    gate.resolve({ ok: true });
    await settle();

    expect(q("[data-support-access-notice]")?.textContent).toContain(
      "Support grant revoked.",
    );
    expect(
      gets().filter((r) => r.path.startsWith("/v1/support-access/grants"))
        .length,
    ).toBeGreaterThan(grantReadsBefore);
  });

  it("a 500 keeps the failure card and no notice", async () => {
    supportMutationReply = () => apiFailure(500);
    await mountSupportAccess();
    await click(q(`[data-support-access-revoke="${GRANT}"]`));
    await confirmDialog("support-access-revoke");

    expect(q('[data-support-access-mutation-failure="error"]')).not.toBeNull();
    expect(q("[data-support-access-notice]")).toBeNull();
  });
});

// ===========================================================================
// POST /v1/break-glass/{activate,revoke} — support-access
// ===========================================================================

describe("Break-glass — POST /v1/break-glass/activate", () => {
  async function fillBreakGlassForm() {
    await mountSupportAccess();
    await type(q('[data-testid="mint-organization-id"]'), ORG);
    await type(q('[data-testid="mint-reason"]'), "Ransomware containment");
    await type(q('[data-testid="break-glass-user-id"]'), COLLEAGUE);
  }

  it("asks first with the danger tone; cancel activates nothing", async () => {
    await fillBreakGlassForm();
    await click(screen.getByRole("button", { name: "Activate break-glass" }));

    const d = dialog("break-glass-activate");
    expect(d).not.toBeNull();
    expect(d!.getAttribute("data-confirm-action-tone")).toBe("danger");
    expect(d!.textContent).toContain("bypasses the ordinary permission model");
    expect(writes()).toHaveLength(0);

    await cancelDialog("break-glass-activate");
    expect(writes()).toHaveLength(0);
    expect(q("[data-support-access-notice]")).toBeNull();
  });

  it("confirm posts the full emergency body once, re-reads, then announces", async () => {
    const gate = deferred<unknown>();
    supportMutationReply = () => gate.promise;
    await fillBreakGlassForm();
    const emergencyReadsBefore = gets().filter((r) =>
      r.path.startsWith("/v1/break-glass/grants"),
    ).length;

    await click(screen.getByRole("button", { name: "Activate break-glass" }));
    await confirmDialog("break-glass-activate");

    expect(writes()).toHaveLength(1);
    expect(posts()[0].path).toBe("/v1/break-glass/activate");
    expect(JSON.parse(posts()[0].body as string)).toEqual({
      teamId: WS,
      organizationId: ORG,
      emergencyUserId: COLLEAGUE,
      reason: "Ransomware containment",
      grantedRole: "EMERGENCY_READ_ONLY",
    });
    expect(q("[data-support-access-notice]")).toBeNull();

    gate.resolve({ ok: true });
    await settle();

    expect(q("[data-support-access-notice]")?.textContent).toContain(
      "Break-glass access activated.",
    );
    expect(
      gets().filter((r) => r.path.startsWith("/v1/break-glass/grants")).length,
    ).toBeGreaterThan(emergencyReadsBefore);
  });

  it("a 500 shows the failure card and activates nothing", async () => {
    supportMutationReply = () => apiFailure(500);
    await fillBreakGlassForm();
    await click(screen.getByRole("button", { name: "Activate break-glass" }));
    await confirmDialog("break-glass-activate");

    expect(q('[data-support-access-mutation-failure="error"]')).not.toBeNull();
    expect(q("[data-support-access-notice]")).toBeNull();
  });
});

describe("Break-glass — POST /v1/break-glass/revoke", () => {
  it("asks first; cancel keeps the emergency grant untouched", async () => {
    await mountSupportAccess();
    await click(q(`[data-break-glass-revoke="${EMERGENCY}"]`));

    const d = dialog("break-glass-revoke");
    expect(d).not.toBeNull();
    expect(d!.textContent).toContain("cut immediately");
    expect(writes()).toHaveLength(0);

    await cancelDialog("break-glass-revoke");
    expect(writes()).toHaveLength(0);
  });

  it("confirm posts { teamId, grantId } once, re-reads the emergency grants, then announces", async () => {
    const gate = deferred<unknown>();
    supportMutationReply = () => gate.promise;
    await mountSupportAccess();
    const emergencyReadsBefore = gets().filter((r) =>
      r.path.startsWith("/v1/break-glass/grants"),
    ).length;

    await click(q(`[data-break-glass-revoke="${EMERGENCY}"]`));
    await confirmDialog("break-glass-revoke");

    expect(writes()).toHaveLength(1);
    expect(posts()[0].path).toBe("/v1/break-glass/revoke");
    expect(JSON.parse(posts()[0].body as string)).toEqual({
      teamId: WS,
      grantId: EMERGENCY,
    });
    expect(q("[data-support-access-notice]")).toBeNull();

    gate.resolve({ ok: true });
    await settle();

    expect(q("[data-support-access-notice]")?.textContent).toContain(
      "Break-glass grant revoked.",
    );
    expect(
      gets().filter((r) => r.path.startsWith("/v1/break-glass/grants")).length,
    ).toBeGreaterThan(emergencyReadsBefore);
  });

  it("a 500 keeps the failure card, no notice", async () => {
    supportMutationReply = () => apiFailure(500);
    await mountSupportAccess();
    await click(q(`[data-break-glass-revoke="${EMERGENCY}"]`));
    await confirmDialog("break-glass-revoke");

    expect(q('[data-support-access-mutation-failure="error"]')).not.toBeNull();
    expect(q("[data-support-access-notice]")).toBeNull();
  });
});
