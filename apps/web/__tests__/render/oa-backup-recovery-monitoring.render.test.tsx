/**
 * OA-10 / OA-47 / OA-38 / OA-11 — rendered, not source-read.
 *
 *   Readiness (OA-10 / OA-47): the three recorded facts (verified backup,
 *     off-host copy, restore drill) render apart, each with a state from the
 *     shared vocabulary and its recorded time; a configured date renders as a
 *     declaration and never as a tested restore; the provider is known/unknown.
 *   Recovery (OA-38): the page and its two confirmation dialogs describe the
 *     checks that execute — and say that nothing is restored.
 *   Monitoring (OA-11): the three blocks render from the payload; a failed read
 *     renders a failure and no block; a missing secret is a named prerequisite.
 */

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, cleanup, fireEvent } from "@testing-library/react";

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
  usePathname: () => "/admin/platform",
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

import { ToastProvider } from "../../components/ui";
import { ConfirmActionProvider } from "../../components/ui/ConfirmActionModal";
import { MonitoringReadiness } from "../../components/admin/MonitoringReadiness";
import OperationsReadinessPage from "../../app/(app)/admin/platform/readiness/page";
import OperationsRecoveryPage from "../../app/(app)/admin/platform/recovery/page";

const ISO = "2026-12-05T12:00:00.000Z";

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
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
}

beforeEach(() => {
  getReply = () => {
    throw new Error("no GET fixture installed");
  };
});

// ===========================================================================
// Readiness — OA-10 / OA-47
// ===========================================================================

function fact(state: string, recordedAtUtc: string | null, maxAgeHours: number, name: string) {
  return {
    state,
    recordedAtUtc,
    maxAgeHours,
    source: "recorded_run",
    proves: `PROVES:${name}`,
    detail: `DETAIL:${name}`,
  };
}

function posture(backup: Record<string, unknown>) {
  return {
    posture: {
      generatedAtUtc: ISO,
      backup: {
        objectLockEnabled: true,
        objectLockMode: "COMPLIANCE",
        objectLockRetainDays: 2920,
        objectLockStatus: { mode: "disabled", checkedAtUtc: ISO },
        databaseBackupPolicyUrl: null,
        databaseBackupProvider: null,
        artifactRegeneration: { reportRegenAvailable: true, note: "regen" },
        ...backup,
      },
      mfaThrottle: { store: "redis", shared: true, productionReady: true, reason: "shared" },
      keys: { signerProvider: "aws-kms", keyVersioned: true, keyVersionUnknownReason: null },
      resiliency: {
        runtimeReadinessSummary: {
          status: "SOMETHING_NEW",
          ranAtUtc: ISO,
          subsystemCount: 3,
          degradedSubsystems: [],
          unavailableReason: null,
        },
        schemaDriftSummary: {
          status: "healthy",
          driftFingerprint: null,
          failureCount: 0,
          checkedCount: 10,
          unavailableReason: null,
        },
      },
      knownLimitations: ["limitation one"],
    },
  };
}

describe("Readiness — backup evidence is three recorded facts and one declaration (OA-10 / OA-47)", () => {
  it("a stale drill beside a configured 'restore tested' date is NOT shown as tested, and the gate is not green", async () => {
    getReply = () =>
      posture({
        databaseBackup: "backup_recorded",
        databaseBackupReason: "A database backup is recorded. Still missing: a recent restore drill.",
        databaseBackupLastVerifiedAtUtc: ISO,
        databaseRestoreTestedAtUtc: "2026-09-01T00:00:00.000Z",
        databaseBackupLaunchActionRequired: true,
        databaseBackupEvidence: {
          verifiedBackup: fact("healthy", ISO, 48, "backup"),
          offHostCopy: fact("healthy", ISO, 48, "offhost"),
          restoreDrill: fact("stale", "2026-09-01T00:00:00.000Z", 840, "drill"),
          configurationAssertion: {
            provider: "Neon PITR",
            backupLastVerifiedAtUtc: null,
            restoreTestedAtUtc: "2026-12-04T00:00:00.000Z",
            note: "ASSERTION-NOTE",
          },
          provider: {
            known: true,
            name: "Repository backup services (pg_dump cycle)",
            source: "recorded_runs",
            detail: "PROVIDER-DETAIL",
          },
        },
      });
    await mount(<OperationsReadinessPage />);

    expect(screen.getByTestId("db-backup-last-verified").getAttribute("data-state")).toBe("healthy");
    expect(screen.getByTestId("db-backup-offhost").getAttribute("data-state")).toBe("healthy");
    const drill = screen.getByTestId("db-restore-tested");
    expect(drill.getAttribute("data-state")).toBe("stale");
    expect(screen.getByTestId("db-restore-tested-state").textContent).toBe("Stale");
    expect(drill.textContent).toContain("counts for 35 days");
    expect(drill.textContent).toContain("PROVES:drill");

    // The configured date is a declaration, in its own block.
    const assertion = screen.getByTestId("db-backup-assertion");
    expect(assertion.textContent).toContain("Configuration assertion (not evidence)");
    expect(assertion.textContent).toContain("Restore declared tested");
    expect(assertion.textContent).toContain("ASSERTION-NOTE");

    // The gate is not green and the old claim is gone.
    expect(screen.getByTestId("db-backup-action-required")).toBeTruthy();
    expect(screen.queryByTestId("db-backup-verified")).toBeNull();
    expect(document.body.textContent).not.toContain("Verified + restore tested");
    expect(document.body.textContent).not.toContain("Backed up and restore tested");

    expect(screen.getByTestId("db-backup-provider").textContent).toContain(
      "Repository backup services",
    );
  });

  it("nothing recorded: each fact reads 'None recorded', the provider is Unknown, never green", async () => {
    getReply = () =>
      posture({
        databaseBackup: "no_backup_recorded",
        databaseBackupReason: "No database backup is recorded and no provider is declared.",
        databaseBackupLastVerifiedAtUtc: null,
        databaseRestoreTestedAtUtc: null,
        databaseBackupLaunchActionRequired: true,
        databaseBackupEvidence: {
          verifiedBackup: fact("not_measured", null, 48, "backup"),
          offHostCopy: fact("unavailable", null, 48, "offhost"),
          restoreDrill: fact("not_measured", null, 840, "drill"),
          configurationAssertion: {
            provider: null,
            backupLastVerifiedAtUtc: null,
            restoreTestedAtUtc: null,
            note: "Nothing is declared through configuration.",
          },
          provider: { known: false, name: null, source: "none", detail: "Unknown: nothing recorded." },
        },
      });
    await mount(<OperationsReadinessPage />);
    expect(screen.getByTestId("db-backup-last-verified-state").textContent).toBe("None recorded");
    expect(screen.getByTestId("db-backup-offhost-state").textContent).toBe("Unavailable");
    expect(screen.getByTestId("db-restore-tested-at").textContent).toBe("No recorded run");
    expect(screen.getByTestId("db-backup-provider-none").textContent).toBe("Unknown");
    expect(screen.getByTestId("db-backup-assertion-state").textContent).toBe("Nothing declared");
  });

  it("an unrecognised runtime status word is not painted healthy (tone from state, OA-37)", async () => {
    getReply = () =>
      posture({
        databaseBackup: "no_backup_recorded",
        databaseBackupReason: "r",
        databaseBackupLastVerifiedAtUtc: null,
        databaseRestoreTestedAtUtc: null,
        databaseBackupLaunchActionRequired: true,
      });
    await mount(<OperationsReadinessPage />);
    // An API without the evidence block says so rather than inventing facts.
    expect(screen.getByTestId("db-backup-evidence-absent")).toBeTruthy();
    const runtime = screen.getByTestId("runtime-status");
    const schema = screen.getByTestId("schema-status");
    // Same component, different state: the two badges must not share a style.
    expect(runtime.getAttribute("style")).not.toBe(schema.getAttribute("style"));
  });
});

// ===========================================================================
// Recovery — OA-38
// ===========================================================================

function recoveryGets(path: string): Reply {
  if (path.startsWith("/v1/operations/recovery?")) {
    return {
      readiness: {
        objectLockMode: "verified",
        lastBackupReport: null,
        lastRestoreReport: null,
        unsupportedDomains: ["infrastructure_database_backups", "full_disaster_recovery_rehearsal"],
      },
      recentReports: [],
      recentReportsCap: 20,
    };
  }
  throw new Error(`unexpected GET ${path}`);
}

describe("Recovery — copy describes the validations that execute (OA-38)", () => {
  it("the page lists the real checks, says nothing is restored, and points to Readiness", async () => {
    getReply = recoveryGets;
    await mount(<OperationsRecoveryPage />);
    const block = screen.getByTestId("recovery-what-executes");
    expect(block.textContent).toContain("Neither run reads a database backup or restores a database");
    expect(block.textContent).toContain("They are not a restore drill");
    expect(screen.getByTestId("recovery-backup-checks").textContent).toContain(
      "Audit-trail continuity over the last 24 hours",
    );
    expect(screen.getByTestId("recovery-backup-checks").textContent).toContain(
      "Database backups (not read by this run)",
    );
    expect(screen.getByTestId("recovery-restore-checks").textContent).toContain(
      "Queue / Redis reachability",
    );
    expect(screen.getByTestId("recovery-restore-checks").textContent).toContain(
      "Full disaster-recovery rehearsal",
    );
    expect(screen.getByTestId("recovery-readiness-link").getAttribute("href")).toBe(
      "/admin/platform/readiness",
    );
    // The explicit unsupported states are still on the page.
    const unsupported = screen.getByTestId("unsupported-domains");
    expect(unsupported.textContent).toContain("infrastructure_database_backups");
    expect(unsupported.textContent).toContain("full_disaster_recovery_rehearsal");
  });

  it("the confirmation dialogs no longer claim a backup set is checked or a restore is rehearsed", async () => {
    getReply = recoveryGets;
    await mount(<OperationsRecoveryPage />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("run-backup-validation"));
    });
    await settle();
    let text = document.body.textContent ?? "";
    expect(text).toContain("It does not read or verify a database backup");
    expect(text).not.toContain("most recent backup set");

    cleanup();
    await mount(<OperationsRecoveryPage />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("run-restore-validation"));
    });
    await settle();
    text = document.body.textContent ?? "";
    expect(text).toContain("It does not restore a database or any object, and it is not a restore drill");
    expect(text).not.toContain("Rehearses a restore");
    expect(text).not.toContain("isolated validation target");
  });
});

// ===========================================================================
// Monitoring readiness — OA-11
// ===========================================================================

function monitoring(over: Record<string, unknown> = {}) {
  return {
    generatedAtUtc: ISO,
    metricsEndpoint: {
      state: "degraded",
      configuration: "token_missing",
      unauthenticatedResponse: "503 METRICS_SCRAPE_TOKEN_NOT_CONFIGURED",
      scraperObserved: "not_measured",
      detail: "METRICS-DETAIL",
      prerequisite: "Set METRICS_SCRAPE_TOKEN",
    },
    watchdog: {
      state: "degraded",
      enabled: true,
      observedAtUtc: ISO,
      lastEvaluatedAtUtc: ISO,
      evaluationMaxAgeSeconds: 900,
      activeSignals: [
        {
          fingerprint: "worker-fleet-not-live",
          category: "WORKER_FLEET_DOWN",
          title: "No worker is live",
          firstSeenAtUtc: ISO,
          lastAlertAcceptedAtUtc: null,
        },
      ],
      undeliveredAtLastEvaluation: 1,
      detail: "WATCHDOG-DETAIL",
    },
    alertDelivery: {
      state: "not_measured",
      activeProvider: "noop",
      channels: [
        { channel: "webhook", supported: true, configured: false, receiverFormat: null, detail: "d" },
        { channel: "email", supported: false, configured: false, receiverFormat: null, detail: "d" },
      ],
      thisProcess: {
        sentAccepted: 0,
        failed: 0,
        suppressedByRateLimit: 0,
        lastAttemptAtUtc: null,
        lastAttemptAccepted: null,
        lastAttemptReason: null,
      },
      detail: "DELIVERY-DETAIL",
      prerequisite: "Set OPS_ALERT_WEBHOOK_URL",
    },
    prerequisites: ["Set METRICS_SCRAPE_TOKEN", "Set OPS_ALERT_WEBHOOK_URL"],
    ...over,
  };
}

describe("MonitoringReadiness — metrics, watchdog and alert delivery (OA-11)", () => {
  it("renders the three blocks with states from the payload, and names the missing secrets", async () => {
    getReply = (path) => {
      expect(path).toBe("/v1/admin/platform/monitoring");
      return monitoring();
    };
    await mount(<MonitoringReadiness />);

    expect(screen.getByTestId("monitoring-readiness").getAttribute("data-read")).toBe("ok");
    expect(screen.getByTestId("monitoring-metrics-state").getAttribute("data-state")).toBe("degraded");
    expect(screen.getByTestId("monitoring-metrics-configuration").textContent).toBe(
      "No scrape token — endpoint answers 503",
    );
    expect(screen.getByTestId("monitoring-metrics").textContent).toContain(
      "503 METRICS_SCRAPE_TOKEN_NOT_CONFIGURED",
    );

    expect(screen.getByTestId("monitoring-watchdog-state").getAttribute("data-state")).toBe("degraded");
    const signals = screen.getByTestId("monitoring-watchdog-signals");
    expect(signals.textContent).toContain("No worker is live");
    expect(signals.textContent).toContain("no alert accepted by a receiver yet");

    expect(screen.getByTestId("monitoring-delivery-state").getAttribute("data-state")).toBe(
      "not_measured",
    );
    expect(screen.getByTestId("monitoring-delivery-webhook").textContent).toBe("Not configured");
    expect(screen.getByTestId("monitoring-delivery-email").textContent).toBe(
      "Not supported by this build",
    );
    expect(screen.getByTestId("monitoring-delivery-last").textContent).toBe(
      "None sent since it started",
    );

    const prerequisites = screen.getByTestId("monitoring-prerequisites");
    expect(prerequisites.textContent).toContain("Set METRICS_SCRAPE_TOKEN");
    expect(prerequisites.textContent).toContain("Set OPS_ALERT_WEBHOOK_URL");
  });

  it("an unavailable watchdog state does NOT render 'no signal held'", async () => {
    getReply = () =>
      monitoring({
        watchdog: {
          state: "unavailable",
          enabled: true,
          observedAtUtc: ISO,
          lastEvaluatedAtUtc: null,
          evaluationMaxAgeSeconds: 900,
          activeSignals: [],
          undeliveredAtLastEvaluation: null,
          detail: "The watchdog state store did not answer within 2000 ms.",
        },
      });
    await mount(<MonitoringReadiness />);
    expect(screen.getByTestId("monitoring-watchdog-state").textContent).toBe("Unavailable");
    expect(screen.queryByTestId("monitoring-watchdog-no-signals")).toBeNull();
    expect(screen.queryByTestId("monitoring-watchdog-signals")).toBeNull();
    expect(screen.getByTestId("monitoring-watchdog-last-run").textContent).toBe("None recorded");
    expect(screen.getByTestId("monitoring-watchdog").textContent).toContain("Not known");
  });

  it("a healthy watchdog says so only from a healthy state", async () => {
    getReply = () =>
      monitoring({
        watchdog: {
          state: "healthy",
          enabled: true,
          observedAtUtc: ISO,
          lastEvaluatedAtUtc: ISO,
          evaluationMaxAgeSeconds: 900,
          activeSignals: [],
          undeliveredAtLastEvaluation: 0,
          detail: "The watchdog evaluated recently and holds no signal.",
        },
        prerequisites: [],
      });
    await mount(<MonitoringReadiness />);
    expect(screen.getByTestId("monitoring-watchdog-state").textContent).toBe("Healthy");
    expect(screen.getByTestId("monitoring-watchdog-no-signals")).toBeTruthy();
    expect(screen.queryByTestId("monitoring-prerequisites")).toBeNull();
  });

  it("a failed read renders a failure and none of the three blocks", async () => {
    const failure = Object.assign(new Error("request failed"), { statusCode: 500 });
    getReply = () => failure;
    await mount(<MonitoringReadiness />);
    const root = screen.getByTestId("monitoring-readiness");
    expect(root.getAttribute("data-read")).toBe("failed");
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(root.textContent).toContain("not a statement");
    expect(screen.queryByTestId("monitoring-metrics")).toBeNull();
    expect(screen.queryByTestId("monitoring-watchdog")).toBeNull();
    expect(screen.queryByTestId("monitoring-delivery")).toBeNull();
    expect(root.textContent).not.toContain("request failed");
  });

  it("an empty body is a failed read, not three empty blocks", async () => {
    getReply = () => ({});
    await mount(<MonitoringReadiness />);
    expect(screen.getByTestId("monitoring-readiness").getAttribute("data-read")).toBe("failed");
  });

  it("W4 (PRA-B-04) — the recorded delivery attempts are listed read-only, newest first", async () => {
    const attempt = (outcome: string, extra: Record<string, unknown> = {}) => ({
      attemptedAtUtc: ISO,
      notice: "start",
      category: "WORKER_NOT_LIVE",
      severity: "HIGH",
      fingerprint: "worker-not-live",
      attempt: 1,
      outcome,
      httpStatus: null,
      reason: null,
      willRetry: false,
      ...extra,
    });
    const base = monitoring();
    getReply = () =>
      monitoring({
        alertDelivery: {
          ...(base.alertDelivery as object),
          state: "failed",
          history: {
            recent: [
              attempt("REFUSED", { httpStatus: 503, reason: "webhook_http_503" }),
              attempt("TIMEOUT", { reason: "webhook_timeout", willRetry: true }),
              attempt("ACCEPTED", { notice: "resolved" }),
            ],
            lastAccepted: attempt("ACCEPTED"),
            lastFailed: attempt("REFUSED"),
            last24h: { REFUSED: 1, TIMEOUT: 1, ACCEPTED: 1 },
          },
        },
      });
    await mount(<MonitoringReadiness />);
    const items = screen.getAllByTestId("monitoring-delivery-attempt");
    expect(items.map((i) => i.getAttribute("data-outcome"))).toEqual(["REFUSED", "TIMEOUT", "ACCEPTED"]);
    expect(items[0]!.textContent).toContain("(HTTP 503)");
    expect(items[1]!.textContent).toContain("retried");
    expect(items[2]!.textContent).toContain("resolved notice");
    expect(screen.getByTestId("monitoring-delivery-history-24h").textContent).toMatch(/1 refused/i);
    expect(screen.getByTestId("monitoring-delivery").querySelector("button")).toBeNull();
  });

  it("W4 — an unread delivery record is said, never drawn as an empty history", async () => {
    const base = monitoring();
    getReply = () => monitoring({ alertDelivery: { ...(base.alertDelivery as object), history: null } });
    await mount(<MonitoringReadiness />);
    expect(screen.getByTestId("monitoring-delivery-history-unread")).toBeTruthy();
    expect(screen.queryByTestId("monitoring-delivery-history-empty")).toBeNull();
  });
});
