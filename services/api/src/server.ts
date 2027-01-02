// Phase P2.0B — OTEL must initialise BEFORE Fastify / Prisma /
// BullMQ load so HTTP / pg / ioredis are auto-instrumented. This
// side-effect import is a no-op when OTEL_ENABLED is not "true".
import "./observability/otel-bootstrap.js";
import { installReportLocaleContext } from "./services/reports/report-locale-context.js";
import {
  PRESENTATION_CONTRACT_HEADER,
  PRESENTATION_CONTRACT_MIN_CLIENT,
  PRESENTATION_CONTRACT_MIN_CLIENT_HEADER,
  CLIENT_CAPABILITIES_HEADER,
  CLIENT_REPORT_ACCEPTED_HEADER,
  CLIENT_REPORTED_CONTRACT_HEADER,
  PRESENTATION_CONTRACT_ROUTE_EPOCH,
  PRESENTATION_CONTRACT_ROUTE_EPOCH_HEADER,
  PRESENTATION_CONTRACT_VERSION,
  imageReferenceDrift,
} from "@proovra/shared";
import { randomUUID } from "node:crypto";
import {
  LEGACY_RECORD_NEEDS_REVIEW,
  legacyVocabularyViolation,
} from "./services/collaboration-team/legacy-vocabulary.js";
import Fastify from "fastify";
import { registerRequestSessionScope } from "./services/auth/request-session-context.js";
import type { FastifyBaseLogger } from "fastify";
import { demoRequestsRoutes } from "./routes/demo-requests.routes.js";
import { adminDemoRequestsRoutes } from "./routes/admin-demo-requests.routes.js";
import { contactSalesRoutes } from "./routes/contact-sales.routes.js";
import { adminContactSalesRoutes } from "./routes/admin-contact-sales.routes.js";
import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import { ZodError } from "zod";
import { prisma } from "./db.js";
import { usersRoutes } from "./routes/users.routes.js";
import { platformContextRoutes } from "./routes/platform-context.routes.js";
import { annotateRequestEvent, captureException, initSentry } from "./observability/sentry.js";
import { runBackgroundOperation } from "./runtime/background-work.js";
import { readFastifyClientError } from "./observability/fastify-client-error.js";
// CR1 Phase D — legacy `auditMiddleware` removed. The canonical audit
// chain is wired into each route via the canonical audit facade (emitTenantAudit/emitPlatformAudit) from
// `services/platform-audit-log.service.ts` (hash-chained, DB-backed).
import { evidenceRoutes } from "./routes/evidence.routes.js";
import { captureRoutes } from "./routes/capture.routes.js";
// Phase 1B citizen capture ingest — RETIRED in UC-0 (answers 410; the
// canonical secure intake flow replaces it). Still registered so outdated
// clients get an explicit answer.
import { citizenCaptureRoutes } from "./routes/citizen-capture.routes.js";
// Phase 1B — Capture Trust routes (device attestation + Ed25519 signature
// + provenance projection). Real route module already exists on disk; this
// import + registration below closes the gap that left the routes
// unwired in production builds.
import { captureTrustRoutes } from "./routes/capture-trust.routes.js";
import { legalRoutes } from "./routes/legal.routes.js";
import { withdrawalRoutes } from "./routes/withdrawals.routes.js";
// Phase 2A — Reviewer Workspace routes (coding schemas, disagreements,
// QC samples, reviewer metrics). Canonical module; same wire-up gap.
import { reviewerWorkspaceRoutes } from "./routes/reviewer-workspace.routes.js";
// Phase 2B — External Reviewer Portal routes (token sessions, dashboard,
// per-evidence review, decisions, comments, watermark).
import { externalPortalRoutes } from "./routes/external-portal.routes.js";
// Phase 3A — Redaction Platform routes (projects/versions/regions/
// detections/decisions/approvals/derivatives).
import { redactionRoutes } from "./routes/redaction.routes.js";
// Phase 3B — Intelligence Platform routes (intelligence records,
// reviewer corrections, cost controls, executive metrics, audit
// transparency).
import { intelligencePlatformRoutes } from "./routes/intelligence-platform.routes.js";
// Phase 4A — Trust Center + Organization Governance surface. Auth-gated,
// workspace-scoped. Exposes trust articles, subprocessors, status-page
// probes, org departments, delegated admin, policy engine, access reviews,
// and cross-org collaboration endpoints.
import { trustAndGovernanceRoutes } from "./routes/trust-and-governance.routes.js";
import { bootstrapObjectLockVerification } from "./bootstrap/object-lock-verification.js";
import { authRoutes } from "./routes/auth.routes.js";
import { extensionOAuthRoutes } from "./routes/extension-oauth.routes.js";
import { teamsRoutes } from "./routes/teams.routes.js";
import { collaborationTeamsRoutes } from "./routes/collaboration-teams.routes.js";
import { collaborationCompletionRoutes } from "./routes/collaboration-completion.routes.js";
// Phase B0 — Workspace URL alias. Rewrites `/v1/workspaces/*` to
// `/v1/teams/*` at the onRequest hook so the existing 2,497-line
// `teams.routes.ts` handlers are exposed under the new canonical
// product vocabulary without duplication.
import { rewriteWorkspaceAliasUrl } from "./routes/workspace-alias.plugin.js";
// PHASE 13 §1 (NEW-022) — canonical proxy-trust policy → Fastify trustProxy.
import {
  assertProxyTrustPolicyValidOrThrow,
  fastifyTrustProxy,
} from "./middleware/client-ip.js";
import { assertEvidenceSignerConfigurationAtStartup } from "./signing/signer.js";
// Phase 2.7X Stage 3 — Organization runtime endpoints (read-only dual-read).
import { organizationsRoutes } from "./routes/organizations.routes.js";
// Phase B0 — Organization governance write surfaces (retention
// template publishing + billing rollup). Narrow, audited, and
// scope-gated; does NOT replace the workspace operational layer.
import { organizationsGovernanceRoutes } from "./routes/organizations-governance.routes.js";
// Phase 8 — Enterprise Production Readiness: org bulk invite + CSV import
// (thin layer over the canonical single-invite path), org operational
// report CSV exports, and platform readiness posture (read-only).
import { organizationsBulkInviteRoutes } from "./routes/organizations-bulk-invite.routes.js";
import { organizationsReportsRoutes } from "./routes/organizations-reports.routes.js";
import { operationsReadinessRoutes } from "./routes/operations-readiness.routes.js";
import {
  classifyCompletedResponse,
  markBoundedOutcome,
  readBoundedOutcome,
} from "./http/bounded-outcome.js";
// Platform Admin Control Center — read-only admin aggregation APIs.
import { adminOverviewRoutes } from "./routes/admin-overview.routes.js";
import { adminPlatformHealthRoutes } from "./routes/admin-platform-health.routes.js";
import { adminPlatformMonitoringRoutes } from "./routes/admin-platform-monitoring.routes.js";
import { adminCostsRoutes } from "./routes/admin-costs.routes.js";
import { adminAdoptionRoutes } from "./routes/admin-adoption.routes.js";
import { adminSearchRoutes } from "./routes/admin-search.routes.js";
import { adminTimelineRoutes } from "./routes/admin-timeline.routes.js";
import { adminAlertsRoutes } from "./routes/admin-alerts.routes.js";
import { adminExecutiveRoutes } from "./routes/admin-executive.routes.js";
import { adminOrganizationsRoutes } from "./routes/admin-organizations.routes.js";
import { adminWorkspacesRoutes } from "./routes/admin-workspaces.routes.js";
import { adminPlatformTelemetryRoutes } from "./routes/admin-platform-telemetry.routes.js";
import { workspaceOperationsRoutes } from "./routes/workspace-operations.routes.js";
import { adminUsersRoutes } from "./routes/admin-users.routes.js";
import { adminEvidenceOpsRoutes } from "./routes/admin-evidence-ops.routes.js";
import { adminSecurityRoutes } from "./routes/admin-security.routes.js";
import { adminBillingRoutes, adminInternalPlanGrantRoutes } from "./routes/admin-billing.routes.js";
// Phase 3 — Enterprise Identity: DNS-verified organization domain ownership.
import { organizationDomainsRoutes } from "./routes/organization-domains.routes.js";
// Phase A.1C — Account-level operational priorities (above-workspace surface).
// Phase C — Operational Inbox (caller-scoped unified attention stream).
import { meInboxRoutes } from "./routes/me-inbox.routes.js";
import { presenceRoutes } from "./routes/presence.routes.js";
import { notificationPreferencesRoutes } from "./routes/notification-preferences.routes.js";
// Phase 2.7Z+ — E2E-only rate-limit reset endpoint (404 in production).
import { testRateLimitRoutes } from "./routes/_test-rate-limit.routes.js";
import { billingRoutes } from "./routes/billing.routes.js";
import { webhooksRoutes } from "./routes/webhooks.routes.js";
import { casesRoutes } from "./routes/cases.routes.js";
import { searchRoutes } from "./routes/search.routes.js";
// Secret-gated internal reindex endpoint
// (`POST /v1/internal/search/reindex`). Separate from the user-auth
// `POST /v1/search/reconcile` surface so an operator can repair an
// empty `evidence_search_documents` table from inside the container
// without minting a user token.
import { internalReindexRoutes } from "./routes/internal-reindex.routes.js";
import { internalLifecycleRoutes } from "./routes/internal-lifecycle.routes.js";
import { reviewerOpsRoutes } from "./routes/reviewer-ops.routes.js";
// Phase C0 — Reviewer Console aggregator. Composes the existing
// reviewer-ops services into one bounded envelope for the canonical
// /review page (Queue · Mine · Escalations · SLA · Workload).
import { reviewerConsoleRoutes } from "./routes/reviewer-console.routes.js";
import { externalReviewRoutes } from "./routes/external-review.routes.js";
import { uploadSessionsRoutes } from "./routes/upload-sessions.routes.js";
import { integrationsUploadsRoutes } from "./routes/integrations-uploads.routes.js";
import { mediaIntelligenceRoutes } from "./routes/media-intelligence.routes.js";
// Wave 5 — Internal worker→API callback for automatic provider extraction.
// Guarded by `requireInternalServiceAuth` (X-Internal-Service-Token).
// Exists ONLY so services/worker/src/media-intelligence.processor.ts can
// invoke runProviderOperation + runExtractionInline without cross-importing
// API source into the worker Docker image. NEVER reachable from a
// public/user-authenticated session.
import { internalMediaIntelligenceExtractRoutes } from "./routes/internal-media-intelligence-extract.routes.js";
// Wave 3 Phase 7B — Producer-mode probe bootstrap. Side-effect import
// that registers the four producer-mode probes against the shared-runtime
// probe-registry seam. MUST be imported before any route handler runs.
// See services/media-intelligence/probe-bootstrap.ts.
import "./services/media-intelligence/probe-bootstrap.js";
import { intelligenceCapabilitiesRoutes } from "./routes/intelligence-capabilities.routes.js";
import { investigationDiagnosticsRoutes } from "./routes/investigation-diagnostics.routes.js";
import { graphRoutes } from "./routes/graph.routes.js";
import {
  adminIdentityRoutes,
  adminIdentityRuntimeRoutes,
} from "./routes/admin-identity.routes.js";
import { adminProvisioningRoutes } from "./routes/admin-provisioning.routes.js";
import { scimRoutes } from "./routes/scim.routes.js";
// PHASE 12B C6 — session-authenticated SCIM administration, kept in its own
// file so the /v2/scim protocol surface stays bearer-token-only by contract.
import { scimAdminRoutes } from "./routes/scim-admin.routes.js";
import { ssoAuthRoutes } from "./routes/sso-auth.routes.js";
// R8.2 — Real SAML SP routes (HTTP-Redirect + HTTP-POST ACS + SP metadata).
// Registered separately from sso-auth.routes.ts which handles OIDC.
import { samlAuthRoutes } from "./routes/saml-auth.routes.js";
// 2026-10-28 — IDP_REAUTH step-up: the system browser's begin call. The
// callback half lives in the SAML ACS / OIDC callback above (never a session).
import { stepUpIdpRoutes } from "./routes/step-up-idp.routes.js";
import { aiRoutes } from "./routes/ai.routes.js";
import { enterpriseRoutes } from "./routes/enterprise.routes.js";
// CR1 Phase B — legacy `webhookRoutes` (per-org in-memory webhooks) deleted.
// Canonical webhook management lives in `integrations.routes.ts` +
// `services/integrations/webhooks.service.ts`.
import analyticsRoutes from "./routes/analytics.routes.js";
import { adminAuditRoutes } from "./routes/admin-audit.routes.js";
import { workflowRoutes } from "./routes/workflow.routes.js";
import { workflowIntakeLinksRoutes } from "./routes/workflow-intake-links.routes.js";
import { externalIntakeRoutes } from "./routes/external-intake.routes.js";
import { evidenceRequestsRoutes } from "./routes/evidence-requests.routes.js";
import { notificationsRoutes } from "./routes/notifications.routes.js";
import { automationRoutes } from "./routes/automation.routes.js";
import { automationWebhooksRoutes } from "./routes/automation-webhooks.routes.js";
// Phase E4 — bounded operational analytics. Team-scoped, capability-gated
// (ANALYTICS_VIEW). Read-only surface, no mutations, no fake metrics —
// every value is source-traceable to a real Prisma model.
import { analyticsOperationsRoutes } from "./routes/analytics-operations.routes.js";
import { governanceRoutes } from "./routes/governance.routes.js";
import { verificationShareRoutes } from "./routes/verification-share.routes.js";
import { evidenceRetentionVerificationRoutes } from "./routes/evidence-retention-verification.routes.js";
import { publicPackageVerificationRoutes } from "./routes/public-package-verification.routes.js";
import { workspaceAiPolicyRoutes } from "./routes/workspace-ai-policy.routes.js";
import { aiCaseRoutes } from "./routes/ai-case.routes.js";
import { aiReviewerRoutes } from "./routes/ai-reviewer.routes.js";
import { aiEvidenceRoutes } from "./routes/ai-evidence.routes.js";
import { reviewerCriteriaRoutes } from "./routes/reviewer-criteria.routes.js";
import { aiSearchRoutes } from "./routes/ai-search.routes.js";
import { orgNotificationPolicyRoutes } from "./routes/org-notification-policy.routes.js";
import { governanceLifecycleRoutes } from "./routes/governance-lifecycle.routes.js";
import { governanceOperationsRoutes } from "./routes/governance-operations.routes.js";
import { productAndLifecycleRoutes } from "./routes/product-and-lifecycle.routes.js";
import { integrationsRoutes } from "./routes/integrations.routes.js";
import { integrationsApiRoutes } from "./routes/integrations-api.routes.js";
import { securityRoutes } from "./routes/security.routes.js";
import { reliabilityRoutes } from "./routes/reliability.routes.js";
import { reviewOperationsRoutes } from "./routes/review-operations.routes.js";
import { intelligenceRoutes } from "./routes/intelligence.routes.js";
import { collaborationRoutes } from "./routes/collaboration.routes.js";
import { identityRoutes } from "./routes/identity.routes.js";
import { enterpriseSecurityRoutes } from "./routes/enterprise-security.routes.js";
import { communicationsRoutes } from "./routes/communications.routes.js";
import { identitySecurityRoutes } from "./routes/identity-security.routes.js";
// PHASE 13 (NEW-058) — contact-factor enrolment, extracted from
// identity-security.routes.ts so that file stays an orchestrator. Same
// canonical session model, same factor authority; a sibling plugin, not a
// second surface.
import { identitySecurityContactFactorRoutes } from "./routes/identity-security-contact-factors.routes.js";
// 2026-10-28 — passkeys / security keys: the account's WebAuthn factors.
import { passkeyRoutes } from "./routes/passkey.routes.js";
// R8.1.1 — MFA REST surface (TOTP enroll/verify, factors, recovery
// codes, challenge). Sub-domain of the canonical identity surface;
// not a parallel auth system.
import { mfaRoutes } from "./routes/mfa.routes.js";
import { identityLinksRoutes } from "./routes/identity-links.routes.js";
import { accountDataExportRoutes } from "./routes/account-data-export.routes.js";
import { organizationDataExportRoutes } from "./routes/organizations.routes.js";
import { accountClosureRoutes } from "./routes/account-closure.routes.js";
// R8.1.4 — admin MFA lifecycle + lost-factor recovery routes. Same
// canonical session model as the rest of the identity surface; the
// service layer enforces org-scoped admin authorization.
import { mfaAdminRoutes } from "./routes/mfa-admin.routes.js";
import { identityOperationsCompletionRoutes } from "./routes/identity-operations-completion.routes.js";
// Phase P2.1 — WORM export operations routes (list / detail / manifest /
// reproducibility verify / Object Lock status). Mounted alongside the
// existing `opsRoutes` cluster; these handle immutable export surfacing.
import { operationsExportsRoutes } from "./routes/operations-exports.routes.js";
// P2.3 — queue operations (inventory, failed-jobs, replay safety matrix,
// retry/replay/cancel, worker health). P2.5 — DR recovery (backup +
// restore validation, recovery reports).
import { operationsQueuesRoutes } from "./routes/operations-queues.routes.js";
import { operationsRecoveryRoutes } from "./routes/operations-recovery.routes.js";
// Phase M3 — Insurance SIU bundle (profile + checklist + indicators +
// follow-ups + export bundle). Workspace-scoped and step-up gated on
// the export action.
import { siuRoutes } from "./routes/siu.routes.js";
// P3.1 — signer governance + detached custody attestations.
import { operationsSignersRoutes } from "./routes/operations-signers.routes.js";
import { opsRoutes } from "./routes/ops.routes.js";
import { opsSeedRoutes } from "./routes/ops-seed.routes.js";
import { seedingRefusal } from "./services/ops/operational-seed.service.js";
import { governanceSnapshotRoutes } from "./routes/governance-snapshot.routes.js";
import { runtimeReadinessRoutes } from "./routes/runtime-readiness.routes.js";
import { workflowInstancesRoutes } from "./routes/workflow-instances.routes.js";
import { dashboardRoutes } from "./routes/dashboard.routes.js";
import { caseWorkspaceRoutes } from "./routes/case-workspace.routes.js";
// Phase IA-self-serve-regression-fix — user-scoped reports list
// (`GET /v1/reports`). Complements the workspace-scoped
// `/v1/reports/artifacts` so self-serve PERSONAL users whose
// workspace bootstrap missed the TeamMember row still see their
// own generated reports.
import registerReportsRoutes from "./routes/reports.routes.js";
import { devLoginRoutes, devAuthEnabled } from "./dev/dev-login.js";
import { devBillingCreditsRoutes } from "./dev/dev-billing-credits.routes.js";
import { enterpriseAggregatorsRoutes } from "./routes/enterprise-aggregators.routes.js";
import { runStartupConfigValidation } from "./config/index.js";
// Phase P2.0 — AWS Secrets Manager hydration + runtime health route.
// Both are no-ops when AWS_SECRETS_ENABLED is not "true" — the call
// is safe to leave in place for local dev / Docker.
import { initSecretsManager } from "./config/secrets-manager.js";
import { runtimeSecretsHealthRoutes } from "./routes/runtime-secrets-health.routes.js";
// Phase O1.1 — dedicated OTEL runtime health endpoint so operators can
// verify the bootstrap fired without parsing container logs.
import { runtimeOtelHealthRoutes } from "./routes/runtime-otel-health.routes.js";
import {
  AppError,
  ErrorCode,
  classifyReportability,
  createErrorResponse,
  isAppError,
  isDomainError,
} from "./errors.js";
import { registerCanonicalNotFoundHandler } from "./http/not-found-handler.js";
import { evaluateCookieMutation, isCorsOriginAllowed } from "./http/cors-origin-policy.js";
import { bearerTokenOf, enrollmentCookieOf, sessionCookieOf } from "./middleware/auth.js";
import { redactRequestUrl } from "./http/redact-request-url.js";
import { buildTestStackIsolationReport } from "./ops/test-stack-isolation-report.js";
import {
  installOverloadGate,
  isDatabasePoolTimeout,
  readServerTimeouts,
  sendServerBusy,
} from "./middleware/overload-gate.js";
import { cachedHealthDbProbe } from "./http/health-db-probe.js";
import { installClientContractReportObserver } from "./http/client-contract-report.js";

// UC-SEC-002 / UC-SEC-005 — the CORS origin decision lives in ONE module.

type GeoContext = {
  country?: string;
  city?: string;
  region?: string;
  colo?: string;
};

function extractGeoContext(req: {
  headers: Record<string, string | string[] | undefined>;
}): GeoContext {
  const getHeader = (name: string) => {
    const value = req.headers[name];
    if (Array.isArray(value)) return value[0];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };

  const country = getHeader("cf-ipcountry");
  const city = getHeader("cf-ipcity");
  const region =
    getHeader("cf-region") ??
    getHeader("cf-region-code") ??
    getHeader("x-vercel-ip-country-region");
  const colo = getHeader("cf-ray");

  const geo: GeoContext = {};

  if (country) geo.country = country;
  if (city) geo.city = city;
  if (region) geo.region = region;
  if (colo) geo.colo = colo;

  return geo;
}

function buildRequestContext(req: {
  id: string;
  method: string;
  url: string;
  params?: unknown;
  user?: { sub?: string };
  evidenceId?: string;
  geo?: GeoContext;
}) {
  const context: Record<string, unknown> = {
    requestId: req.id,
    method: req.method,
    url: redactRequestUrl(req.url, req.params),
  };

  if (req.user?.sub) context.userId = req.user.sub;
  if (req.evidenceId) context.evidenceId = req.evidenceId;
  if (req.geo && Object.keys(req.geo).length > 0) context.geo = req.geo;

  return context;
}

function emitOperationalAlert(
  logger: FastifyBaseLogger,
  params: {
    requestId: string;
    reason: string;
    err?: unknown;
    context?: Record<string, unknown>;
  }
) {
  logger.error(
    {
      alert: true,
      severity: "critical",
      requestId: params.requestId,
      reason: params.reason,
      ...(params.context ?? {}),
      ...(params.err ? { err: params.err } : {}),
    },
    "operational.alert"
  );
}

/**
 * A warning-level operational signal: something an operator should see and
 * fix — a provider missing from this environment — that is NOT a crash. The
 * critical `operational.alert` above stays reserved for faults.
 */
function emitOperationalSignal(
  logger: FastifyBaseLogger,
  params: {
    requestId: string;
    reason: string;
    code: string;
    context?: Record<string, unknown>;
  }
) {
  logger.warn(
    {
      signal: true,
      severity: "warning",
      requestId: params.requestId,
      reason: params.reason,
      errorCode: params.code,
      ...(params.context ?? {}),
    },
    "operational.signal"
  );
}

function normalizeUnknownError(err: unknown): AppError | null {
  if (isAppError(err)) {
    return err;
  }

  if (err instanceof ZodError) {
    const firstIssue = err.issues[0];
    return new AppError(
      ErrorCode.VALIDATION_ERROR,
      "Request validation failed",
      firstIssue
        ? {
            field: firstIssue.path.join(".") || undefined,
            reason: firstIssue.message,
            value: "received",
          }
        : undefined
    );
  }

  return null;
}

// =============================================================================
// Phase O Stage 4 — additive central error mappings
// =============================================================================
//
// The legacy handler above continues to own:
//   - AppError (every route's structured business error)
//   - ZodError → VALIDATION_ERROR via createErrorResponse
//   - everything else → INTERNAL_SERVER_ERROR via createErrorResponse
//
// Stage 4 adds three NEW wire-shapes that the legacy handler cannot emit
// (its createErrorResponse path is fixed to ErrorCode + canonical message).
// These mappings are TRIED FIRST inside setErrorHandler so the legacy
// path is preserved verbatim for anything that doesn't match.
//
//   1. ZodError                              → 400 INVALID_INPUT with bounded fields[]
//   2. Prisma P2022 / P2021                  → 503 SCHEMA_NOT_READY
//   3. Prisma other known-request errors     → 500 DATABASE_ERROR
//
// All three honour the same anti-leak invariants the legacy handler
// uses: no stack traces, no env names, no SQL fragments, no raw Prisma
// `message` body in the client response. Internal logging emits the
// full structured diagnostic so operators can triage.

const ZOD_FIELD_LIMIT = 5;
const ZOD_MESSAGE_LIMIT = 200;
const ZOD_FIELD_PATH_LIMIT = 120;
const ZOD_FIELD_MESSAGE_LIMIT = 200;

type ZodFieldSummary = {
  path: string;
  code: string;
  message: string;
};

type ZodWirePayload = {
  status: 400;
  body: {
    error: {
      code: "INVALID_INPUT";
      message: string;
      fields: ZodFieldSummary[];
      requestId: string | null;
    };
  };
  log: {
    issueCount: number;
    fields: ZodFieldSummary[];
  };
};

function buildZodWirePayload(
  err: ZodError,
  requestId: string | null,
): ZodWirePayload {
  const issues = Array.isArray(err.issues) ? err.issues : [];
  const fields: ZodFieldSummary[] = issues.slice(0, ZOD_FIELD_LIMIT).map((issue) => {
    const path = Array.isArray(issue.path) ? issue.path.join(".") : "";
    return {
      path: typeof path === "string" ? path.slice(0, ZOD_FIELD_PATH_LIMIT) : "",
      code: typeof issue.code === "string" ? issue.code : "invalid",
      message:
        typeof issue.message === "string"
          ? issue.message.slice(0, ZOD_FIELD_MESSAGE_LIMIT)
          : "Invalid value",
    };
  });

  const firstField = fields[0];
  const overflow = issues.length > ZOD_FIELD_LIMIT;
  const baseSummary = firstField
    ? `Invalid input: ${firstField.path || "<root>"} — ${firstField.message}`
    : "Invalid input.";
  const summary = (
    overflow ? `${baseSummary} (+${issues.length - ZOD_FIELD_LIMIT} more)` : baseSummary
  ).slice(0, ZOD_MESSAGE_LIMIT);

  return {
    status: 400,
    body: {
      error: {
        code: "INVALID_INPUT",
        message: summary,
        fields,
        requestId,
      },
    },
    log: {
      issueCount: issues.length,
      fields,
    },
  };
}

type PrismaKnownDiagnostic = {
  code: string;
  meta: { column: string | null; table: string | null; modelName: string | null };
  message: string;
  /**
   * 2026-12-02 — what PostgreSQL said, through @prisma/adapter-pg's
   * `meta.driverAdapterError.cause`: its SQLSTATE, and for a NOT NULL violation
   * (23502) the column and relation named in its message. Identifiers only; the
   * DETAIL ("Failing row contains …", row values) is never read. The adapter
   * itself reports such a violation as "(not available)" (it looks for "Key (…)").
   */
  database: { sqlState: string | null; column: string | null; relation: string | null };
};

/** The request's Sentry event carries the same safe identifiers (see annotateRequestEvent). */
function annotateDatabaseDiagnostic(diag: PrismaKnownDiagnostic): void {
  const d = diag.database;
  annotateRequestEvent(
    "database",
    { prismaCode: diag.code, model: diag.meta.modelName, sqlState: d.sqlState, column: d.column, relation: d.relation },
    { "db.prisma_code": diag.code, ...(d.sqlState ? { "db.sqlstate": d.sqlState } : {}) },
  );
}

/** The column and relation of a PostgreSQL NOT NULL message, or nulls. Pure; exported for tests. */
export function notNullViolationTarget(message: unknown): { column: string | null; relation: string | null } {
  if (typeof message !== "string") return { column: null, relation: null };
  const m = /null value in column "([^"]{1,120})"(?: of relation "([^"]{1,120})")? violates not-null constraint/.exec(message);
  return { column: m?.[1] ?? null, relation: m?.[2] ?? null };
}

function isPrismaKnownRequestError(err: unknown): err is Error & {
  code: string;
  meta?: Record<string, unknown>;
} {
  if (!(err instanceof Error)) return false;
  if (err.name !== "PrismaClientKnownRequestError") return false;
  const candidate = err as { code?: unknown };
  return typeof candidate.code === "string";
}

export function readPrismaDiagnostic(
  err: Error & { code: string; meta?: Record<string, unknown> },
): PrismaKnownDiagnostic {
  const meta = (err.meta ?? {}) as { column?: unknown; table?: unknown; modelName?: unknown };
  const readMetaString = (key: "column" | "table" | "modelName"): string | null => {
    const value = meta[key];
    return typeof value === "string" ? value.slice(0, 120) : null;
  };
  const cause = ((err.meta ?? {}) as { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } })
    .driverAdapterError?.cause;
  const sqlState = typeof cause?.originalCode === "string" ? cause.originalCode.slice(0, 10) : null;
  const target = sqlState === "23502" ? notNullViolationTarget(cause?.originalMessage) : { column: null, relation: null };
  return {
    code: err.code,
    meta: {
      column: readMetaString("column"),
      table: readMetaString("table"),
      modelName: readMetaString("modelName"),
    },
    message: typeof err.message === "string" ? err.message.slice(0, 300) : "",
    database: { sqlState, column: target.column, relation: target.relation },
  };
}

/**
 * `logStream` (tests only) receives every serialized log line, so a test can
 * prove what the request log writes (UC-SEC-003). Production passes nothing.
 */
export type BuildServerOptions = {
  logStream?: { write(msg: string): void };
  /**
   * Test seam (off unless passed): handed the promise each async route handler
   * returns. A handler's reply can be on the wire while the handler is still
   * running, so a test that asserts "this refusal changed nothing" must wait for
   * the handler itself, not only for the response. Production never passes it.
   */
  onHandlerPromise?: (settled: Promise<unknown>) => void;
};

export async function buildServer(options: BuildServerOptions = {}) {
  initSentry();

  // PHASE 13 §1 (NEW-022) — fail closed on an invalid proxy-trust policy.
  //
  // A misconfigured trust policy silently corrupts every client-IP decision
  // (rate limits, forensic capture, audit). In production this must stop the
  // process from starting rather than run with wrong trust; the assertion
  // throws there and warns-and-falls-closed elsewhere.
  assertProxyTrustPolicyValidOrThrow();
  // F-39 (independent forward audit) — the committed signing fixture is refused
  // at STARTUP outside an explicit development or test environment.
  assertEvidenceSignerConfigurationAtStartup();

  const app = Fastify({
    // PHASE 13 §1.5 — the `/v1/workspaces` → `/v1/teams` alias.
    //
    // This is a SERVER OPTION rather than a hook because Fastify routes before
    // it runs any `onRequest` hook. The alias previously lived in one, so it
    // rewrote a URL the router had already finished with and every
    // `/v1/workspaces/*` request 404'd. See `workspace-alias.plugin.ts`.
    rewriteUrl: (req) => rewriteWorkspaceAliasUrl(req.url),
    // PHASE 13 §1 (NEW-022) — the trust decision is a DECLARED POLICY, resolved
    // by Fastify's own @fastify/proxy-addr, never the boolean `true`.
    //
    //   off  → false        (headers ignored; req.ip = socket peer)
    //   hop  → <N>           (req.ip = the Nth hop from the right)
    //   cidr → <cidr[]>      (req.ip = first hop from the right outside the set)
    //
    // The proven production topology is one Caddy hop with the API bound to
    // 127.0.0.1 (never directly reachable), i.e. API_TRUST_PROXY_MODE=hop,
    // API_TRUSTED_PROXY_HOPS=1. `true` (trust every hop, leftmost wins) is no
    // longer expressible. See middleware/client-ip.ts + proxy-trust-policy.ts.
    trustProxy: fastifyTrustProxy(),
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      base: { service: "api" },
      ...(options.logStream ? { stream: options.logStream } : {}),
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "headers.authorization",
          "headers.cookie",
          "authorization",
          "cookie",
          "token",
          "accessToken",
          "refreshToken",
          "password",
          "secret",
        ],
        censor: "[REDACTED]",
      },
    },
    genReqId: () => randomUUID(),
    disableRequestLogging: true,
    // F-08 (2026-11-15) — a stalled sender is cut (408) instead of holding a
    // socket for ever; handlers and streamed responses are not bounded by it.
    // API_REQUEST_TIMEOUT_MS / API_KEEP_ALIVE_TIMEOUT_MS, middleware/overload-gate.ts.
    ...readServerTimeouts(),
  });
  installReportLocaleContext(app);

  // Image-reference drift (2026-11-26): a container created from a moving tag
  // (`IMAGE_TAG=latest` by hand) says so at start-up, loudly, without refusing
  // to serve: the next release recreates it from its immutable tag.
  {
    const drift = imageReferenceDrift(process.env);
    if (drift) {
      app.log.error({ ...drift }, "release.image_reference_drift");
      captureException(new Error(`release_image_reference_drift: created from ${drift.imageTag}, expected ${drift.expectedTag}`), { ...drift });
    }
  }

  if (options.onHandlerPromise) {
    const track = options.onHandlerPromise;
    app.addHook("onRoute", (route) => {
      const handler = route.handler;
      route.handler = function (this: unknown, req, reply) {
        const result = (handler as (...a: unknown[]) => unknown).call(this, req, reply);
        if (result && typeof (result as Promise<unknown>).then === "function") track(result as Promise<unknown>);
        return result;
      } as typeof handler;
    });
  }

  await app.register(cors, {
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
allowedHeaders: [
  "content-type",
  "authorization",
  "x-web-client",
  "x-internal-key",
  // PHASE 12B CLUSTER 9 — the step-up challenge header. `requireStepUpForSensitiveAction`
  // READS this header, and the web client's step-up retry SETS it, but it was
  // never allow-listed: the browser stripped it on every cross-origin retry, so
  // no sensitive action could ever satisfy its own gate from the product UI.
  // Allow-listing a header the server already validates does not weaken the
  // gate — the challenge must still be started, verified and consumed
  // server-side before the id means anything.
  "x-proovra-step-up-challenge-id",
  /**
   * The active workspace the browser is operating in.
   *
   * Allow-listing it does not make it trusted: the server revalidates the named
   * workspace against membership, status, expiry, organization lifecycle and
   * permission on every request (`authorizeWorkspaceOrFail`), and a workspace
   * the caller cannot act in is refused rather than substituted. What the
   * allow-list decides is only whether the BROWSER is permitted to send it —
   * and without this entry it is not, so the preflight passes, the real request
   * is blocked, and every call from the product fails with an opaque network
   * error rather than an answer. Measured in a browser before it was added.
   */
  "x-proovra-workspace-id",
  // Accepted as an alias for older clients and integrations that already send
  // it. Same revalidation, same refusal.
  "x-team-id",
  // D53 (2026-09-16) — the external reviewer portal carries its session id in
  // this header after sign-in (`resolvePortalSession` reads it and validates it
  // against the grant). It was never allow-listed, so the browser blocked every
  // portal call after sign-in. Allowing the browser to send it trusts nothing.
  "x-portal-session",
  // UC-WEB-003 — the public intake page presents its own open session id back
  // to GET /v1/external-intake/:token to resume after a reload. Header, not
  // URL, so it never reaches logs or Referer. The server re-binds it to the
  // validated link, its open state and the same browser before trusting it.
  "x-proovra-intake-session",
  // REPORT-013 — the public verify page's opaque per-tab view session, so a
  // reload does not spend another use of a use-limited reviewer link. It grants
  // nothing by itself; the share authority hashes it and compares.
  "x-proovra-verify-session",
  // PRO-PSZ-05 — the client's own contract and declared capabilities
  // (reporting only; http/client-contract-report.ts).
  CLIENT_REPORTED_CONTRACT_HEADER,
  CLIENT_CAPABILITIES_HEADER,
  // PRO-X1-11 — the installed extension names its build on every request
  // (`extension/<version>`, apps/extension/src/lib/api-client.ts). Its fetches
  // are CORS-preflighted (no host permissions), so a header missing here made
  // the browser refuse EVERY extension call after the preflight. Identification
  // only: no policy reads it.
  "x-proovra-client",
],
    origin: (origin, cb) => cb(null, isCorsOriginAllowed(origin)),
    // AUD-32 (2026-10-20) — the browser may READ the contract version (a
    // cross-origin response hides every header not exposed).
    // B8-F-401/402 — and the derived route epoch + minimum client contract.
    exposedHeaders: [
      PRESENTATION_CONTRACT_HEADER,
      PRESENTATION_CONTRACT_ROUTE_EPOCH_HEADER,
      PRESENTATION_CONTRACT_MIN_CLIENT_HEADER,
      // PRO-PW-05 — the support reference (a refusal whose body carries no
      // requestId) and the back-off a 429/503 asks for. Neither is a secret:
      // both are already sent; the browser simply hid them cross-origin.
      "x-request-id",
      "retry-after",
      // The public intake budget (external-intake.routes.ts): the contributor
      // page paces its file registrations by these instead of discovering the
      // limit by being refused. Counts and seconds only.
      "ratelimit-limit",
      "ratelimit-remaining",
      "ratelimit-reset",
      CLIENT_REPORT_ACCEPTED_HEADER,
      // M738 — an organization report CSV signals that it hit the row cap
      // only through these (organizations-reports.routes.ts); the web
      // reports page reads them to tell the user older rows were left out.
      "x-report-truncated",
      "x-report-row-cap",
      // OA-15 — the admin audit export says how many rows it carries, whether
      // it stopped at the per-request limit, and the cursor that continues it.
      "x-proovra-export-rows",
      "x-proovra-export-truncated",
      "x-proovra-export-next-cursor",
    ],
  });

  // AUD-32 (2026-10-20) — every response states the presentation contract it
  // was built for, so a client written for an older one can say so instead of
  // interpreting a response it does not understand (release-contract.ts).
  app.addHook("onSend", async (_req, reply, payload) => {
    reply.header(PRESENTATION_CONTRACT_HEADER, String(PRESENTATION_CONTRACT_VERSION));
    // B8-F-401/402 — additive: older clients ignore both (release-contract.ts).
    reply.header(PRESENTATION_CONTRACT_ROUTE_EPOCH_HEADER, String(PRESENTATION_CONTRACT_ROUTE_EPOCH));
    reply.header(PRESENTATION_CONTRACT_MIN_CLIENT_HEADER, String(PRESENTATION_CONTRACT_MIN_CLIENT));
    // PRO-PSZ-05 — this API allow-lists the client report headers, so a
    // browser client may start sending them (an older API never says so).
    reply.header(CLIENT_REPORT_ACCEPTED_HEADER, "1");
    return payload;
  });
  // PRO-PSZ-05 — and reads what a client reports (reporting only, DEC-23).
  installClientContractReportObserver(app);

  // F-08 (2026-11-15) — overload is refused fast (503 + Retry-After) before
  // any authentication read, after CORS so a browser can read the refusal.
  installOverloadGate(app);

  await app.register(cookie);

  registerRequestSessionScope(app);

  // AUD-021 — CSRF guard for COOKIE-authenticated mutations, on every route.
  //
  // The session cookie is SameSite=lax on .proovra.com, so any sibling
  // subdomain is "same-site" and the browser attaches the cookie to a form or
  // fetch it sends here; nothing checked where a cookie-authenticated POST came
  // from. A state-changing request that carries the session cookie and no
  // bearer token must now name a trusted web origin (Origin, else Referer) and
  // must not be `Sec-Fetch-Site: cross-site` — the same allow-list CORS uses.
  // Bearer clients (mobile, extension, API, the web's server side) are
  // authenticated by their token and are unaffected; preflights are answered by
  // CORS before this runs (OPTIONS is a safe method here too).
  app.addHook("onRequest", async (req, reply) => {
    const header = (name: string): string | undefined => {
      const v = req.headers[name];
      return Array.isArray(v) ? v[0] : v;
    };
    const verdict = evaluateCookieMutation({
      method: req.method,
      hasBearer: bearerTokenOf(req).length > 0,
      hasSessionCookie: Boolean(sessionCookieOf(req) ?? enrollmentCookieOf(req)),
      origin: header("origin"),
      referer: header("referer"),
      secFetchSite: header("sec-fetch-site"),
    });
    if (!verdict.ok) {
      req.log.warn(
        { requestId: req.id, method: req.method, reason: verdict.reason },
        "auth.cookie_mutation_refused",
      );
      return reply.code(403).send(
        createErrorResponse(ErrorCode.FORBIDDEN, req.id, { reason: verdict.reason }),
      );
    }
  });

  // Enterprise launch hardening — direct CSV upload for the org bulk-invite
  // import route (POST /v1/orgs/:id/invites/csv). Scoped to the text/csv +
  // application/csv content types ONLY, so JSON / multipart / urlencoded
  // bodies are completely unaffected (this is NOT a global text parser).
  // Parsed as a raw string (the route validates + parses + audits it);
  // hard 256 KiB cap → oversize bodies get Fastify's 413 automatically.
  const rawCsvBodyParser = (
    _req: unknown,
    body: string,
    done: (err: Error | null, body?: string) => void,
  ) => {
    done(null, body);
  };
  app.addContentTypeParser(
    "text/csv",
    { parseAs: "string", bodyLimit: 256 * 1024 },
    rawCsvBodyParser,
  );
  app.addContentTypeParser(
    "application/csv",
    { parseAs: "string", bodyLimit: 256 * 1024 },
    rawCsvBodyParser,
  );
  // Phase 18 — Twilio webhook payloads are application/x-www-form-urlencoded.
  // We parse them into a flat object so the webhook routes can read
  // req.body[key] without pulling in @fastify/formbody. The parser is
  // strict: 64 KiB max, percent-decoded, no nested keys.
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string", bodyLimit: 64 * 1024 },
    (_req, body, done) => {
      try {
        const text = typeof body === "string" ? body : body.toString("utf8");
        const out: Record<string, string> = {};
        const parsed = new URLSearchParams(text);
        for (const [k, v] of parsed.entries()) {
          out[k] = v;
        }
        done(null, out);
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  app.addHook("onRequest", async (req, reply) => {
    const requestWithMeta = req as typeof req & {
      startTimeMs?: number;
      geo?: GeoContext;
    };

    requestWithMeta.startTimeMs = Date.now();
    requestWithMeta.geo = extractGeoContext({
      headers: req.headers as Record<string, string | string[] | undefined>,
    });

    const childContext: Record<string, unknown> = { requestId: req.id };
    if (requestWithMeta.geo && Object.keys(requestWithMeta.geo).length > 0) {
      childContext.geo = requestWithMeta.geo;
    }

    req.log = req.log.child(childContext);

    reply.header("x-request-id", req.id);
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "same-origin");
    reply.header("permissions-policy", "geolocation=(self)");

    // Phase 11 — CSP for the API surface. We serve JSON / signed
    // redirects, never HTML, so a strict "default-src 'none'" is the
    // correct posture. `frame-ancestors 'none'` doubles up the
    // x-frame-options protection for browsers that respect CSP only.
    reply.header(
      "content-security-policy",
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    // Phase 11 — prevent cross-origin pages from embedding API
    // responses in resource contexts (img/script/etc.). Belt + braces
    // with CORS.
    reply.header("cross-origin-resource-policy", "same-origin");
    reply.header("cross-origin-opener-policy", "same-origin");

    if (process.env.NODE_ENV === "production") {
      reply.header(
        "strict-transport-security",
        "max-age=63072000; includeSubDomains; preload"
      );
    }
  });

  // CR1 Phase D — legacy `auditMiddleware` hook removed. It wrote to the
  // in-memory `services/audit.service.ts` tombstone on every state-
  // mutating request. Per-route canonical audit writes via
  // the canonical audit facade remain in place.

  /**
   * A CREDENTIAL IN A PATH IS STILL A CREDENTIAL.
   *
   * Invitation accept links carry their single-use token as a PATH SEGMENT,
   * and this hook logged `req.url` verbatim — so every accept attempt, valid
   * or not, wrote a live invitation token into the application log, where it
   * outlives the click and reaches every log sink and backup.
   *
   * The token is replaced, not the line: the path shape is what an operator
   * reads to know which endpoint was hit, and it stays legible.
   *
   * Redaction is a backstop, not the fix. The fix is that Phase 2 stops
   * minting these links; this makes the ones already in flight non-toxic.
   */
  // UC-SEC-003 — every token-bearing path segment and query value is redacted
  // by the ONE canonical redactor (http/redact-request-url.ts), which also
  // covers the invitation routes this hook used to list by hand.

  app.addHook("onResponse", async (req, reply) => {
    const requestWithMeta = req as typeof req & {
      startTimeMs?: number;
      evidenceId?: string;
      geo?: GeoContext;
    };

    const start = requestWithMeta.startTimeMs;
    const durationMs = typeof start === "number" ? Date.now() - start : null;

    const logContext: Record<string, unknown> = {
      requestId: req.id,
      statusCode: reply.statusCode,
      method: req.method,
      url: redactRequestUrl(req.url, req.params),
      durationMs,
    };

    if (req.user?.sub) logContext.userId = req.user.sub;
    if (requestWithMeta.evidenceId) {
      logContext.evidenceId = requestWithMeta.evidenceId;
    }
    if (requestWithMeta.geo && Object.keys(requestWithMeta.geo).length > 0) {
      logContext.geo = requestWithMeta.geo;
    }

    // WCC-NEW-002 — a declared bounded outcome is not paged as a crash. See
    // http/bounded-outcome.ts for the whole decision; unmarked >= 500 stays
    // critical.
    const bounded = readBoundedOutcome(req);
    const treatment = classifyCompletedResponse(reply.statusCode, bounded);

    if (treatment === "INFRASTRUCTURE_ERROR") {
      req.log.error(logContext, "request.completed.infrastructure_error");
      emitOperationalAlert(req.log, {
        requestId: req.id,
        reason: "api_5xx_response",
        context: logContext,
      });
      return;
    }

    if (
      bounded &&
      (treatment === "BOUNDED_UNAVAILABLE" ||
        treatment === "BOUNDED_UNAVAILABLE_SIGNAL")
    ) {
      req.log.warn(
        { ...logContext, errorCode: bounded.code, reportability: bounded.reportability },
        "request.completed.bounded_unavailable",
      );
      if (treatment === "BOUNDED_UNAVAILABLE_SIGNAL") {
        emitOperationalSignal(req.log, {
          requestId: req.id,
          reason: "bounded_unavailable",
          code: bounded.code,
          context: logContext,
        });
      }
      return;
    }

    if (reply.statusCode >= 400) {
      req.log.warn(logContext, "request.completed.business_error");
      return;
    }

    req.log.info(logContext, "request.completed");
  });

  /**
   * PHASE 12 — POINT 7 CORRECTIVE PASS (2026-08-05): a canonical 404.
   *
   * Fastify's default not-found body is `{"message":"route post:/v1/... not
   * found"}` — a different shape from every other error this API emits, and
   * one that echoes the requested path back verbatim.
   *
   * This surfaced only now because the guest-login retirement test could never
   * reach its real assertion: it boots a server, and in a unit process
   * `buildServer()` had been failing, so the suite silently took its
   * source-inspection fallback. Fixing the test environment made the server
   * boot, the real branch run for the first time, and the inconsistency
   * visible. The canonical shape is what the rest of the contract uses.
   */
  registerCanonicalNotFoundHandler(app);

  app.setErrorHandler((err, req, reply) => {
    const requestWithMeta = req as typeof req & {
      evidenceId?: string;
      geo?: GeoContext;
    };

    const requestContext = buildRequestContext(requestWithMeta);
    const requestId = typeof req.id === "string" ? req.id : null;

    // -----------------------------------------------------------------
    // Phase O Stage 4 — additive central mappings (tried FIRST).
    //
    // We honour AppError above all other shapes. The legacy
    // `normalizeUnknownError` already returns an AppError for AppError
    // inputs, so we defer AppError handling to the legacy path below
    // and only intercept here for ZodError + Prisma known-request
    // errors that need wire shapes the legacy path cannot emit.
    //
    // Per-route handlers in Stage 3 remain the FIRST line of defence:
    // every route already converted `.parse()` → `.safeParse()` and
    // every Prisma call site has bounded try/catch. These central
    // mappings are belt-and-braces for any route that forgets.
    // -----------------------------------------------------------------
    if (!isAppError(err) && err instanceof ZodError) {
      const wire = buildZodWirePayload(err, requestId);
      req.log.warn(
        {
          ...requestContext,
          errorCode: "INVALID_INPUT",
          statusCode: 400,
          zodIssueCount: wire.log.issueCount,
          zodFields: wire.log.fields,
        },
        "request.failed.validation",
      );
      return reply.code(wire.status).send(wire.body);
    }

    // Members re-audit N-8 — a legacy Collaboration Team row still holding a
    // value outside the vocabulary refuses any later write (23514): a typed
    // 409 for the operator, never a 500 or a Sentry incident.
    {
      const constraint = isAppError(err) ? null : legacyVocabularyViolation(err);
      if (constraint) {
        req.log.warn(
          { ...requestContext, errorCode: LEGACY_RECORD_NEEDS_REVIEW.code, statusCode: 409, constraint },
          "request.refused.legacy_vocabulary_row",
        );
        return reply.code(409).send({ error: { ...LEGACY_RECORD_NEEDS_REVIEW, requestId } });
      }
    }

    // F-08 (2026-11-15) — the pool could not hand out a connection within
    // DATABASE_POOL_CONNECTION_TIMEOUT_MS: overload, answered like the gate.
    if (!isAppError(err) && isDatabasePoolTimeout(err)) {
      req.log.warn({ ...requestContext, errorCode: "SERVER_BUSY", statusCode: 503 }, "request.failed.database_pool_timeout");
      return sendServerBusy(req, reply);
    }

    if (!isAppError(err) && isPrismaKnownRequestError(err)) {
      const diag = readPrismaDiagnostic(err);

      if (diag.code === "P2022" || diag.code === "P2021") {
        req.log.warn(
          {
            ...requestContext,
            errorCode: "SCHEMA_NOT_READY",
            statusCode: 503,
            prismaCode: diag.code,
            prismaMissingColumn: diag.meta.column,
            prismaMissingTable: diag.meta.table,
            prismaModelName: diag.meta.modelName,
            prismaMessage: diag.message,
          },
          "request.failed.schema_not_ready",
        );
        return reply.code(503).send({
          error: {
            code: "SCHEMA_NOT_READY",
            message: "Resource temporarily unavailable.",
            requestId,
          },
        });
      }

      // Any other Prisma known-request error (P1xxx connection,
      // P2002 unique constraint, P2003 FK, P2025 not found, etc.) —
      // we map to DATABASE_ERROR 500 with a generic message. Route
      // handlers that need finer-grained mapping (e.g., 409 on a
      // unique violation) MUST catch the Prisma error themselves and
      // throw an AppError before this central handler runs. That
      // route-layer-first contract is preserved.
      req.log.error(
        {
          ...requestContext,
          errorCode: "DATABASE_ERROR",
          statusCode: 500,
          prismaCode: diag.code,
          prismaMissingColumn: diag.meta.column,
          prismaMissingTable: diag.meta.table,
          prismaModelName: diag.meta.modelName,
          prismaMessage: diag.message,
          db: diag.database,
        },
        "request.failed.database_error",
      );
      annotateDatabaseDiagnostic(diag);
      captureException(err, { ...requestContext, dbSqlState: diag.database.sqlState, dbColumn: diag.database.column, dbRelation: diag.database.relation });
      return reply.code(500).send({
        error: {
          code: "DATABASE_ERROR",
          message: "Request failed.",
          requestId,
        },
      });
    }

    // -----------------------------------------------------------------
     // Phase 400-CLIENT-ERROR-HARDENING — Fastify itself emits a family
     // of FST_ERR_* codes for malformed client requests:
     //
     //   FST_ERR_CTP_INVALID_JSON_BODY   → 400 (body claims JSON, isn't)
     //   FST_ERR_CTP_BODY_TOO_LARGE      → 413
     //   FST_ERR_CTP_INVALID_CONTENT_LENGTH → 400
     //   FST_ERR_CTP_INVALID_MEDIA_TYPE  → 415
     //   FST_ERR_VALIDATION              → 400 (schema)
     //
     // These are CLIENT behaviour (often bots probing endpoints), not
     // server bugs. The previous fallthrough sent them to the
     // `request.failed.infrastructure` branch → `captureException` →
     // high-priority Sentry alert, which polluted the issue list with
     // noise like "Body is not valid JSON but content-type is set to
     // application/json" on POST /v1/auth/email/register.
     //
     // New behaviour: any FastifyError-shaped object with a 4xx
     // statusCode is a client error. We warn-log + return Fastify's
     // canonical {error, message, statusCode} shape and skip Sentry.
     // We deliberately do NOT log the request body (it may contain
     // unparseable bytes or credentials the user typed by mistake).
     // -----------------------------------------------------------------
    const fastifyClientError = readFastifyClientError(err);
    if (fastifyClientError) {
      req.log.warn(
        {
          ...requestContext,
          errorCode: fastifyClientError.code,
          statusCode: fastifyClientError.statusCode,
        },
        "request.failed.client_error",
      );
      return reply.code(fastifyClientError.statusCode).send({
        error: fastifyClientError.error,
        message: fastifyClientError.message,
        statusCode: fastifyClientError.statusCode,
      });
    }

    // PHASE 12 — POINT 7 CORRECTIVE PASS (2026-08-05): typed domain errors are
    // answered on the wire from their OWN declaration, before the legacy
    // AppError path and long before the infrastructure fallthrough.
    //
    // The fallthrough is where "Free evidence limit reached" ended up: not an
    // AppError, not a ZodError, so it was logged at error level, captured to
    // Sentry, paged as an operational alert, and returned to the browser as a
    // 500. A published plan limit is none of those things.
    //
    // A DomainError carries the httpStatus, the public code, the bounded
    // public message and the reportability, so this branch does not have to
    // guess any of them — and the public message is the ONLY thing that
    // crosses the wire, which is how the org-policy failure stops leaking an
    // Organization UUID to the client.
    if (isDomainError(err)) {
      const logPayload = {
        ...requestContext,
        errorCode: err.publicCode,
        statusCode: err.httpStatus,
        reportability: err.reportability,
        ...err.metadata,
      };
      if (err.reportability !== "UNEXPECTED") {
        // The response hook reads this: a declared outcome is not paged as
        // an infrastructure failure, whatever its status.
        markBoundedOutcome(req, {
          code: err.publicCode,
          reportability: err.reportability,
          severity: err.severity,
        });
      }
      if (err.reportability === "UNEXPECTED") {
        req.log.error(logPayload, "request.failed.domain_unexpected");
        captureException(err, requestContext);
      } else if (err.severity === "critical") {
        req.log.error(logPayload, "request.failed.domain");
      } else {
        req.log.warn(logPayload, "request.failed.domain");
      }
      // F-03/F-08 (2026-11-15) — a refusal that states when to come back
      // (busy, overload) says so the way every client already reads it.
      if (typeof err.metadata.retryAfterSeconds === "number" && err.metadata.retryAfterSeconds > 0) {
        reply.header("Retry-After", String(Math.ceil(err.metadata.retryAfterSeconds)));
      }
      return reply.code(err.httpStatus).send({
        error: {
          code: err.publicCode,
          message: err.publicMessage,
          requestId,
        },
      });
    }

    const appError = normalizeUnknownError(err);

    if (appError) {
      req.log.warn(
        {
          ...requestContext,
          errorCode: appError.code,
          statusCode: appError.statusCode,
          details: appError.details,
        },
        "request.failed.business"
      );

      const errorResponse = createErrorResponse(
        appError.code,
        req.id,
        appError.details,
        appError.message
      );

      return reply.code(appError.statusCode).send(errorResponse);
    }

    // PHASE 12 — POINT 7 CORRECTIVE PASS: the belt-and-braces half.
    //
    // The authorities that matter now throw `DomainError` and are answered
    // above. This catches the ad-hoc `Object.assign(new Error(), {statusCode,
    // code})` throwers that have not been converted yet — the shape used by
    // teams.routes, identity-mode, the workspace lifecycle services and others.
    // An error carrying a 4xx is a client-visible outcome a route already
    // decided on; it is not a server fault, and paging an operator for one is
    // how a real incident gets lost in the noise.
    //
    // It is DOWNGRADED, never suppressed: the request still fails, it is still
    // logged with its code, and the response still says so. Only the
    // error-level capture and the operational page are withheld. Anything
    // without a 4xx keeps its full treatment.
    const reportability = classifyReportability(err);
    if (reportability !== "UNEXPECTED") {
      const legacyStatus =
        typeof (err as { statusCode?: unknown })?.statusCode === "number"
          ? ((err as { statusCode: number }).statusCode)
          : 400;
      const legacyCode =
        typeof (err as { code?: unknown })?.code === "string"
          ? ((err as { code: string }).code)
          : "REQUEST_REFUSED";
      req.log.warn(
        {
          ...requestContext,
          errorCode: legacyCode,
          statusCode: legacyStatus,
          reportability,
          legacyErrorShape: true,
        },
        "request.failed.business_untyped",
      );
      return reply.code(legacyStatus).send({
        error: {
          code: legacyCode,
          message: "Request refused.",
          requestId,
        },
      });
    }

    req.log.error(
      {
        ...requestContext,
        err,
      },
      "request.failed.infrastructure"
    );

    captureException(err, requestContext);
    emitOperationalAlert(req.log, {
      requestId: req.id,
      reason: "unhandled_api_error",
      err,
      context: requestContext,
    });

    const errorResponse = createErrorResponse(
      ErrorCode.INTERNAL_SERVER_ERROR,
      req.id
    );

    return reply.code(500).send(errorResponse);
  });

  // Phase 20 — kept for back-compat. The new canonical endpoints are
  // /healthz (liveness), /readyz (readiness), and /v1/ops/health
  // (authenticated detail). See routes/ops.routes.ts.
  app.get("/health", async (_req, reply) => {
    // An isolated test stack also states its isolation, so an E2E run can
    // refuse to create a single account against a stack that could reach a
    // live service (2026-10-22 incident). Names only, never values — and a
    // deployed process reports nothing new.
    let isolation: Awaited<ReturnType<typeof buildTestStackIsolationReport>> = null;
    try {
      isolation = await buildTestStackIsolationReport();
    } catch {
      // An isolated stack that cannot read its workers' isolation must not
      // look clean: it reports no isolation block at all, which the E2E
      // preflight refuses. A deployed process never reaches this (null above).
      isolation = null;
    }
    // PRO-S1-09 — one shared, short-lived probe result, not a query per call.
    if (await cachedHealthDbProbe(() => prisma.$queryRaw`SELECT 1`)) {
      // OPS-015 — the commit this process runs, so web and API versions can be
      // compared from outside. The web's own /api/health already states its own.
      const revision = (process.env.APP_RELEASE_SHA ?? "").trim() || null;
      return reply.code(200).send({ ok: true, db: "up", revision, ...(isolation ? { isolation } : {}) });
    }
    return reply.code(503).send({ ok: false, db: "down", ...(isolation ? { isolation } : {}) });
  });

  // Phase P2.0 — AWS Secrets Manager hydration. Runs ONCE at boot.
  // No-op when AWS_SECRETS_ENABLED is not "true". On AWS failure we
  // log a bounded warning and continue — fallback to env keeps the
  // app booting. NEVER throws to the bootstrap.
  await initSecretsManager({
    info: (obj, msg) => app.log.info(obj as Record<string, unknown>, msg),
    warn: (obj, msg) => app.log.warn(obj as Record<string, unknown>, msg),
  });

  // Phase 20 — startup config validation. Logs the safe feature
  // snapshot and throws in production when critical config is
  // missing. Non-prod downgrades to a warning so local dev still
  // works.
  // NOTE: this runs AFTER `initSecretsManager` so future validators
  // that consult `getSecret()` see the populated cache.
  runStartupConfigValidation({
    info: (obj, msg) => app.log.info(obj as Record<string, unknown>, msg),
    warn: (obj, msg) => app.log.warn(obj as Record<string, unknown>, msg),
    error: (obj, msg) => app.log.error(obj as Record<string, unknown>, msg),
  });

  // Phase 20 — ops endpoints (/healthz, /readyz, /v1/ops/health,
  // /v1/ops/metrics, /v1/ops/reconcile). Registered FIRST so they're
  // available even if a later route module fails to load.
  await app.register(opsRoutes);
  // PHASE 11 — canonical deep-link resolution + authorized tenant-audit query.
  await app.register((await import("./routes/phase11-tenant.routes.js")).phase11TenantRoutes);
  // Phase P2.0 — runtime secrets-health route (/v1/runtime/secrets-health).
  // Operator-only view of AWS Secrets Manager hydration state. NEVER
  // returns secret values.
  await app.register(runtimeSecretsHealthRoutes);
  // Phase O1.1 — OTEL runtime health endpoint.
  await app.register(runtimeOtelHealthRoutes);
  // CR1 Phase F — env-guarded operational seeding registration.
  // Defense in depth: the route handlers already require
  // requireAuth + governance.policy.manage + a shared seed secret
  // header, but the registration itself is now gated so production
  // deployments do not even mount the surface unless explicitly opted
  // in via OPERATIONAL_SEEDING_ENABLED=true.
  // AUD-0013 — and, in production, OPERATIONAL_SEEDING_ALLOW_PRODUCTION=true:
  // the mount follows the rule the seed itself enforces (seedingRefusal).
  // ENABLED alone mounted the routes in production, where reads need no seed
  // secret, while every write there was refused SEEDING_PROD_GUARDED.
  if (process.env.OPERATIONAL_SEEDING_ENABLED === "true") {
    if (seedingRefusal() === null) {
      await app.register(opsSeedRoutes);
    }
  }
  // Phase IA-home-acceptance — dev/staging-only impersonation login for
  // the Playwright Home acceptance suite. NEVER mounted in production
  // (devAuthEnabled() is false outside an explicit development / test environment — developmentSurfacesAllowed).
  if (devAuthEnabled()) {
    await app.register(devLoginRoutes);
    // Dev-only no-payment credit grant (POST /v1/billing/credits). Not a
    // product surface; never mounted in production. See dev-billing-credits.
    await app.register(devBillingCreditsRoutes);
  }
  await app.register(governanceSnapshotRoutes);
  await app.register(runtimeReadinessRoutes);

  // Phase B0 — the `/v1/workspaces` alias is installed as the `rewriteUrl`
  // server option above, not as a plugin registered here. Registration order
  // was never what made it fire early enough; the Fastify lifecycle was.

  await app.register(authRoutes);
  await app.register(extensionOAuthRoutes);
  await app.register(usersRoutes);
  await app.register(platformContextRoutes);
  await app.register(teamsRoutes);
  // Phase 5 — Collaboration Teams (the new Team Collaboration Platform).
  // Mounted under /v1/collaboration-teams; orthogonal to /v1/teams
  // which remains the runtime workspace administration API.
  await app.register(collaborationTeamsRoutes);
  // Phase 7 — Collaboration Completion endpoints (comments, mentions,
  // notifications, preferences, guests, access reviews, activity v2).
  await app.register(collaborationCompletionRoutes);
  // Phase 2.7X Stage 3 — Organization runtime endpoints. Read-only.
  // Team semantics remain operational authority; these endpoints
  // expose governance metadata only (no evidence/case/reviewer data).
  await app.register(organizationsRoutes);
  // Phase B0 — Org governance write surfaces. Registered AFTER the
  // read-only `organizationsRoutes` so the existing endpoints take
  // precedence on any path collision.
  await app.register(organizationsGovernanceRoutes);
  // Phase 8 — Enterprise Production Readiness. Bulk invite + CSV import
  // reuse the single-invite writes/audit; report exports read existing
  // real data; readiness posture is read-only + platform-admin gated.
  await app.register(organizationsBulkInviteRoutes);
  await app.register(organizationsReportsRoutes);
  await app.register(operationsReadinessRoutes);
  // Platform Admin Control Center — read-only admin aggregation APIs.
  await app.register(adminOverviewRoutes);
  await app.register(adminPlatformHealthRoutes);
  await app.register(adminPlatformMonitoringRoutes);
  await app.register(adminCostsRoutes);
  await app.register(adminAdoptionRoutes);
  await app.register(adminSearchRoutes);
  await app.register(adminTimelineRoutes);
  await app.register(adminAlertsRoutes);
  await app.register(adminExecutiveRoutes);
  await app.register(adminOrganizationsRoutes);
  // ADM-027 — THE workspace directory. The platform's central commercial and
  // tenancy object had no admin surface at all until this route.
  await app.register(adminWorkspacesRoutes);
  // Global runtime telemetry, behind the platform gate. Replaces the workspace
  // -ticketed /v1/ops/metrics + /v1/ops/alerts, which leaked it to any member.
  await app.register(adminPlatformTelemetryRoutes);
  await app.register(workspaceOperationsRoutes);
  await app.register(adminUsersRoutes);
  await app.register(adminEvidenceOpsRoutes);
  await app.register(adminSecurityRoutes);
  await app.register(adminBillingRoutes);
  // INTERNAL PLAN GRANT — Platform Admin + step-up; apply / revoke / read.
  await app.register(adminInternalPlanGrantRoutes);
  // Phase 3 — Enterprise Identity: organization domain verification write
  // surfaces (add / verify / list / remove). Enterprise-gated + step-up.
  await app.register(organizationDomainsRoutes);
  await app.register(meInboxRoutes);
  // Phase G3 — bounded in-process presence routes
  // (heartbeat + here-now query). No persistence, no audit emission.
  await app.register(presenceRoutes);
  // Phase G3.1 — operator notification preferences (per-workspace toggles).
  await app.register(notificationPreferencesRoutes);
  // Phase 2.7Z+ — E2E rate-limit reset endpoint. Gated by the same
  // three-layer defense as auth-test-bypass; 404 in production.
  await app.register(testRateLimitRoutes);
  await app.register(billingRoutes);
  await app.register(webhooksRoutes, { prefix: "/webhooks" });
  await app.register(casesRoutes);
  await app.register(evidenceRoutes);
  await app.register(captureRoutes);
  // Retired citizen capture ingest (410) — see the route module.
  await app.register(citizenCaptureRoutes);
  // Capture Trust routes: device registration / UC-0 direct-capture sessions
  // / session trust timeline / bounded ProvenanceChain projection. The old
  // receipt-only mobile ingest answers 410.
  await app.register(captureTrustRoutes);
  // Phase 4A — Trust Center + Organization Governance. Registered after
  // the core workspace routes so governance depends on team context.
  await app.register(trustAndGovernanceRoutes);
  await app.register(legalRoutes);
  await app.register(withdrawalRoutes);
  await app.register(searchRoutes);
  await app.register(internalReindexRoutes);
  await app.register(internalLifecycleRoutes);
  await app.register(reviewerOpsRoutes);
  // Phase C0 — Reviewer Console aggregator. Read-only; composes
  // existing reviewer-ops services. Registered alongside the
  // per-domain endpoints so deep-drill paths continue to work.
  await app.register(reviewerConsoleRoutes);
  // Phase 2A — Reviewer Workspace routes (coding schemas, disagreements,
  // QC samples, reviewer metrics). Registered adjacent to reviewer-ops +
  // reviewer-console so reviewer surfaces share the same mount point.
  await app.register(reviewerWorkspaceRoutes);
  await app.register(externalReviewRoutes);
  // Phase 2B — External Reviewer Portal routes: token sessions + bounded
  // per-evidence review + decisions + comments + watermark. Mounted after
  // externalReviewRoutes (internal admin surface) so the portal layer
  // composes on top of the same canonical grant + invitation services.
  await app.register(externalPortalRoutes);
  // Phase 3A — Redaction Platform routes: projects/versions/regions/
  // detections/decisions/approvals/derivatives. Workspace-anchored.
  await app.register(redactionRoutes);
  // Phase 3B — Intelligence Platform routes: media intelligence records,
  // reviewer corrections + confidence scoring, cost controls, executive
  // metrics, audit transparency. Registered alongside the legacy
  // mediaIntelligenceRoutes for the new bounded routes.
  await app.register(intelligencePlatformRoutes);
  // Phase 30.5 — Resumable multipart upload session REST surface.
  // Wraps the Phase 30 upload-session service in authorizeOrFail-
  // gated routes. NO storage keys / signed URLs are projected; this
  // is metadata + lifecycle only. The actual byte transfer continues
  // through the existing per-part presigned URL path.
  await app.register(uploadSessionsRoutes);
  // Phase 30.6 — API-key resumable upload surface. Bearer API key,
  // scope `integration.evidence.upload`. Governance + legal-hold gate
  // enforced on session creation; idempotency key required.
  await app.register(integrationsUploadsRoutes);
  // Phase 31 — Media intelligence read API + analyzer trigger.
  // Read-only against EvidencePart / clientSignals; never blocks
  // evidence lifecycle on analyzer failure.
  await app.register(mediaIntelligenceRoutes);
  // Wave 5 — Internal worker→API callback for automatic provider extraction.
  // The route is registered here (after the public media-intelligence
  // surface) so its pre-handler order is deterministic. Auth is the
  // X-Internal-Service-Token bearer header; no end-user session reaches it.
  await app.register(internalMediaIntelligenceExtractRoutes);
  // Wave 1 Phase 3 — Producer-Mode Truth Resolver capability surface.
  // GET /v1/intelligence/capabilities returns the canonical 5-kind
  // producer status array. UI surfaces MUST consume this endpoint;
  // raw env reads (OCR_PRODUCER_MODE, TRANSCRIPT_PRODUCER_MODE,
  // OPENAI_API_KEY) in apps/web are forbidden.
  await app.register(intelligenceCapabilitiesRoutes);
  // Wave 1 Phase 5 — Investigation Diagnostics envelope. Composes
  // workspace counts + queue inventory + producer-mode statuses +
  // last errors into a single GET /v1/investigation/diagnostics
  // response. Read-only; ops-actor gated; anti-enumeration safe.
  await app.register(investigationDiagnosticsRoutes);
  // Phase 32 — Investigation graph routes (read subgraph + manual
  // relationship CRUD). Read-only / write-side authorizeOrFail
  // gated; bounded traversal depth + node/edge caps.
  await app.register(graphRoutes);
  await app.register(adminIdentityRoutes);
  await app.register(adminIdentityRuntimeRoutes);
  await app.register(adminProvisioningRoutes);
  await app.register(scimRoutes);
  await app.register(scimAdminRoutes);
  await app.register(ssoAuthRoutes);
  // R8.2 — SAML SP routes alongside the OIDC routes. Same canonical session
  // model; no parallel auth surface. SAML_ENABLED=false disables at runtime.
  await app.register(samlAuthRoutes);
  await app.register(stepUpIdpRoutes);
  await app.register(aiRoutes);
  await app.register(enterpriseRoutes);
  // CR1 Phase B — legacy `webhookRoutes` registration removed.
  await app.register(analyticsRoutes);
  await app.register(demoRequestsRoutes);
  await app.register(adminDemoRequestsRoutes);
  await app.register(contactSalesRoutes);
  await app.register(adminContactSalesRoutes);
  await app.register(adminAuditRoutes);
  // Phase 2 Workflow Engine — additive routes under /v1/workflow/*. The
  // capture page does not consume these yet; that is Phase 3.
  await app.register(workflowRoutes);
  // Phase 4 Workflow Engine — external intake. Authenticated CRUD for
  // intake links plus the public-facing token redemption surface. Each
  // route file performs its own feature-flag check on every request, so
  // mounting them is always safe; if WORKFLOW_INTAKE_LINKS_ENABLED is not
  // "true" or WORKFLOW_INTAKE_TOKEN_SECRET is unset, every endpoint
  // returns 503 immediately without touching the DB.
  await app.register(workflowIntakeLinksRoutes);
  await app.register(externalIntakeRoutes);
  // Phase 7 — Evidence Request domain (authenticated only).
  await app.register(evidenceRequestsRoutes);
  // Phase 8.5 — Notification admin surface (authenticated only).
  await app.register(notificationsRoutes);
  // Phase E3 — Operational automation foundation (authenticated only).
  // Rules + runs management. Trigger dispatcher + worker execution
  // are deferred to E3.1 (DEF-021).
  await app.register(automationRoutes);
  // Phase E3.2 — Webhook destination + delivery routes (authenticated
  // only). HTTPS-only destinations, SSRF-checked, HMAC-signed delivery.
  await app.register(automationWebhooksRoutes);
  // Phase E4 — bounded operational analytics. Five GET endpoints under
  // /v1/analytics/{operations,reviewer,governance,automation,artifacts}.
  // Team-scoped + ANALYTICS_VIEW gated. Every metric is source-traceable.
  await app.register(analyticsOperationsRoutes);
  // Phase 9 — Governance routes (policy + legal holds; authenticated only).
  await app.register(governanceRoutes);
  // ET-PKG-07 — owner controls for public verification links.
  await app.register(verificationShareRoutes);
  await app.register(evidenceRetentionVerificationRoutes);
  // PROOVRA's public package + signing-key record (README key binding).
  await app.register(publicPackageVerificationRoutes);
  await app.register(workspaceAiPolicyRoutes);
  await app.register(aiCaseRoutes);
  await app.register(aiReviewerRoutes);
  await app.register(aiEvidenceRoutes);
  await app.register(reviewerCriteriaRoutes);
  await app.register(aiSearchRoutes);
  await app.register(orgNotificationPolicyRoutes);
  // Phase 27 — Governance lifecycle (retention policies, destruction
  // queue, lifecycle events, export gate, dashboard).
  await app.register(governanceLifecycleRoutes);
  // Phase 4B — Product packaging + evidence lifecycle routes.
  await app.register(productAndLifecycleRoutes);
  // Phase 27.5 — Governance operationalization (analytics, notifications,
  // export lineage snapshots, reconciliation run + execution listings).
  await app.register(governanceOperationsRoutes);
  // Phase 32.8C — Enterprise dashboard command-center aggregator.
  // Read-only `/v1/dashboard/command-center`. Workspace-scoped,
  // bounded, partial-failure tolerant. No audit emissions.
  await app.register(dashboardRoutes);
  // Phase 32.8D — Cases workspace + Reports artifacts aggregators.
  // Read-only `/v1/cases/summary`, `/v1/cases/:id/workspace`,
  // `/v1/reports/artifacts`. Same partial-failure-tolerant envelope
  // pattern; no audit emissions; never triggers report/package
  // generation or signed-URL creation.
  await app.register(caseWorkspaceRoutes);
  // Phase IA-self-serve-regression-fix — user-scoped reports list.
  await app.register(registerReportsRoutes);
  // Phase 32.8E — Enterprise aggregators for Teams + Governance:
  //   GET /v1/teams/workspace-admin
  //   GET /v1/governance/control-plane
  // All read-only, workspace-scoped, no audit, no custody/billing
  // side effects, partial-failure tolerant. (Phase 12 Point 4 removed
  // the third aggregator, `GET /v1/reviewer-ops/command`; the reviewer
  // aggregator is `GET /v1/reviewer-ops/console`.)
  await app.register(enterpriseAggregatorsRoutes);
  // Phase 10 — Integration platform. Two route trees:
  //   * `integrationsRoutes` — workspace-authenticated admin surface
  //     for managing API keys and webhook endpoints.
  //   * `integrationsApiRoutes` — the public enterprise API consumed
  //     by service accounts via Bearer API keys. Every route inside
  //     guards on `isIntegrationsFeatureEnabled()`, so mounting them
  //     while the feature is off returns 503 from each endpoint without
  //     touching the DB.
  await app.register(integrationsRoutes);
  await app.register(integrationsApiRoutes);
  // Phase 11 — Security operations (admin-only). Mounting is always safe:
  // every route inside requires authenticated OWNER/ADMIN membership and
  // 404s on non-members so non-admin users cannot enumerate.
  await app.register(securityRoutes);
  // Phase 12 — Reliability operations (admin-only) + cron-protected
  // reconciliation sweeper. Same 404-on-non-admin posture.
  await app.register(reliabilityRoutes);
  // Phase 13 — Review operations. Workflow assignment, stage
  // transitions, decisions, SLA, escalation, bulk operations,
  // queue 2.0 + cron-protected SLA sweep.
  await app.register(reviewOperationsRoutes);
  // Phase 15 — Intelligence platform. OCR + transcript extraction
  // foundation, entity extraction, similarity hints, keyword search,
  // semantic search foundation, AI assistance wrapper. Provider
  // abstractions; defaults are no-op so deployments without an
  // engine still return safe responses.
  await app.register(intelligenceRoutes);
  // Phase 16 — Collaboration platform. Discussion threads + messages
  // + mentions + contributor-scoped access. Workspace-internal; never
  // surfaces on public verify.
  await app.register(collaborationRoutes);
  // Phase 17 — Identity & access platform. Member lifecycle, capability
  // grants, delegated admin scopes, service-account hardening,
  // contributor session governance, org security policy, access reviews,
  // and SSO/SCIM readiness. Workspace-internal; never surfaces on
  // public verify. All routes use the access-policy engine and 404 for
  // non-members (anti-enumeration).
  await app.register(identityRoutes);
  await app.register(enterpriseSecurityRoutes);
  // Phase 18 — Enterprise communications & external outreach. Twilio
  // SMS/WhatsApp/Verify OTP behind a provider abstraction; outbound
  // dispatch with retry; inbound delivery + STOP/START webhooks
  // protected by signature validation; operator ops UI. Workspace-
  // internal; public verify NEVER touches these tables. Provider
  // disabled / unconfigured → all sends fail closed as CANCELLED rows.
  await app.register(communicationsRoutes);
  // Phase 22 — Evidence Workflow Engine runtime layer. Reuses the
  // existing Phase 1-4 template + intake-link + intake-session
  // surface; adds the workflow-instance + step-instance + visibility-
  // decision routes on top. Workspace-internal; public verify never
  // touches these tables.
  await app.register(workflowInstancesRoutes);

  // Phase 19 — Enterprise identity security & adaptive access control.
  // MFA policy engine, step-up authentication (via Phase 18 Verify),
  // trusted device tracking, session revocation registry, adaptive
  // risk scoring. requireAuth now consults the revocation registry on
  // every request. Sensitive routes wrap their mutations with
  // requireStepUpForSensitiveAction. Workspace-internal; public
  // verify NEVER touches these tables.
  await app.register(identitySecurityRoutes);
  // NEW-058 — how an account acquires the factor the step-up gate above reads.
  await app.register(identitySecurityContactFactorRoutes);
  // 2026-10-28 — how an account acquires the passkey the step-up ladder's
  // strongest rung reads (enrolment gated by the account step-up).
  await app.register(passkeyRoutes);
  // R8.1.1 — MFA endpoints registered alongside identity-security.
  // Same canonical session + auth model; no parallel auth surface.
  await app.register(mfaRoutes);
  // Lifecycle Phase 3 — connected accounts / login methods.
  await app.register(identityLinksRoutes);
  // Lifecycle Phase 4 — personal account data export.
  await app.register(accountDataExportRoutes);
  // GOV-015 — the organization owner's offboarding data export.
  await app.register(organizationDataExportRoutes);
  await app.register(accountClosureRoutes);
  // R8.1.4 — admin lifecycle + lost-factor recovery endpoints.
  await app.register(mfaAdminRoutes);
  // P1.1 — identity operations completion (SCIM drift + reconciliation,
  // SAML mapping preview/update, SSO health snapshot, bounded session
  // identity timeline). Reuses the existing auth + audit + step-up
  // infrastructure.
  await app.register(identityOperationsCompletionRoutes);
  // P2.1 — immutable export operations routes (`/v1/operations/exports/*`).
  // Deterministic manifest envelope + reproducibility verifier + honest
  // Object Lock surfacing.
  await app.register(operationsExportsRoutes);
  // P2.3 + P2.5 — queue operations + DR recovery routes.
  await app.register(operationsQueuesRoutes);
  await app.register(operationsRecoveryRoutes);
  // Phase M3 — Insurance SIU bundle routes (profile, checklist,
  // indicators, follow-ups, export preflight + bundle). Auth +
  // workspace-scoped + step-up gated on export.
  await app.register(siuRoutes);
  // P3.1 — signer governance + detached custody attestations.
  await app.register(operationsSignersRoutes);

  // Phase C #1 / AUD-010: Object Lock startup verification. Throws in
  // production-shaped envs unless evidence storage meets the retention
  // contract (COMPLIANCE, at least 2920 days, verified on the bucket). There is
  // no bypass.
  await bootstrapObjectLockVerification({
    info: (obj, msg) => app.log.info(obj as Record<string, unknown>, msg),
    warn: (obj, msg) => app.log.warn(obj as Record<string, unknown>, msg),
    error: (obj, msg) => app.log.error(obj as Record<string, unknown>, msg),
  });

  // Runtime schema validation. Inspects the live database against the
  // expected-schema catalog and refuses to boot when a CRITICAL
  // reviewer-ops / governance object is missing — that's a P2022 about
  // to happen. Set SCHEMA_VALIDATION_FAIL_FAST=false (or omit env in
  // dev) to log + continue instead of aborting; recommended only for
  // local development. Production should always fail-fast.
  const schemaValidationFailFast =
    (process.env.SCHEMA_VALIDATION_FAIL_FAST ?? "true").toLowerCase() !== "false";
  try {
    const { validateAtStartup } = await import("./runtime/schema-validation.js");
    await validateAtStartup({
      logger: {
        info: (obj, msg) => app.log.info(obj as Record<string, unknown>, msg),
        warn: (obj, msg) => app.log.warn(obj as Record<string, unknown>, msg),
        error: (obj, msg) => app.log.error(obj as Record<string, unknown>, msg),
      },
      sentryHook: ({ fingerprint, status, failingSubsystems, summary }) => {
        const err = new Error(summary);
        (err as Error & { code?: string }).code =
          status === "critical"
            ? "SCHEMA_DRIFT_CRITICAL"
            : "SCHEMA_DRIFT_DEGRADED";
        captureException(err, {
          schemaDriftFingerprint: fingerprint,
          schemaDriftStatus: status,
          failingSubsystems: failingSubsystems.join(","),
        });
      },
      failFastOnCritical: schemaValidationFailFast,
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err as Error & { code?: string }).code === "SCHEMA_DRIFT_CRITICAL"
    ) {
      // Re-throw so the process exits with non-zero status and the
      // orchestrator restarts/halts. Don't capture again — already
      // tagged by the sentryHook above.
      throw err;
    }
    // Any unexpected validation error: log + continue. We never let
    // an instrumentation bug take the API down.
    app.log.error({ err }, "runtime.schema_validation.unexpected_error");
  }

  // ET-SEC-24 — capture drafts are expired by ONE reaper: the worker's
  // capture-reaper (CAPTURE_DRAFT_REAPER, on by default, a per-row conditional
  // claim + its EXPIRED event). The in-process API sweep and its CLI were a
  // second reaper whose events were built from every SELECTED row, not only
  // those it transitioned; both are retired.

  // WORKSPACE-SCOPE CONVERGENCE (§7.2) — scheduled Operations discovery.
  //
  // Before this, discovery ran ONLY as a lazy side effect of somebody opening
  // Home. A workspace nobody visited was never scanned, and its Operations
  // page rendered "clear" — not because it was, but because nothing had ever
  // looked. "Zero conditions" and "never examined" were indistinguishable on
  // screen, and the second is the one that hides real failures.
  //
  // Every workspace's run is claimed through the ONE reconciliation-run
  // authority, so this scheduler, an operator-triggered run and a page-load
  // `ensure` all contend for the same per-workspace slot. Running it in more
  // than one replica is therefore safe: the losers record contention and do
  // nothing, which is why this has no in-process leader election.
  //
  // Enabled by default. A recovery path that has to be switched on is a
  // recovery path that is off in exactly the deployments that need it.
  if (process.env.OPERATIONS_RECONCILER_ENABLED !== "false") {
    const { runWorkspaceOperationsSweepSafe } = await import(
      "./jobs/workspace-operations-reconciliation.job.js"
    );
    const intervalMs = Number.parseInt(
      process.env.OPERATIONS_RECONCILER_INTERVAL_MS ?? "900000",
      10,
    );
    // DELAYED and JITTERED, never immediate. Immediate would put every replica
    // in a rolling deploy onto the same discovery at the same moment, against
    // a database that has just been migrated — a thundering herd aimed at the
    // component that is itself the recovery path. The jitter is per-process,
    // so replicas spread out without coordinating.
    const startupDelayMs =
      Number.parseInt(
        process.env.OPERATIONS_RECONCILER_STARTUP_DELAY_MS ?? "45000",
        10,
      ) + Math.floor(Math.random() * 30_000);
    const startupHandle = setTimeout(() => {
      void runBackgroundOperation("operations_reconciler", () => runWorkspaceOperationsSweepSafe({ trigger: "startup" }));
    }, startupDelayMs);
    if (typeof (startupHandle as { unref?: () => void }).unref === "function") {
      (startupHandle as { unref?: () => void }).unref!();
    }
    const handle = setInterval(() => {
      void runBackgroundOperation("operations_reconciler", () => runWorkspaceOperationsSweepSafe({ trigger: "scheduler" }));
    }, intervalMs);
    if (typeof (handle as { unref?: () => void }).unref === "function") {
      (handle as { unref?: () => void }).unref!();
    }
    app.addHook("onClose", async () => {
      clearTimeout(startupHandle);
      clearInterval(handle);
    });
    app.log.info(
      { intervalMs, startupDelayMs },
      "operations_reconciler.scheduled",
    );
  } else {
    // A disabled reconciler is a DECISION, and a decision nobody can see is
    // indistinguishable from a bug. Operations has no other automatic
    // discovery path now that the Home-triggered one is demoted, so switching
    // this off is stated once, loudly, at boot.
    app.log.warn({ reconciler: "operations" }, "operations_reconciler.disabled");
  }

  // BILLING DEPENDENT-CANCELLATION CONVERGENCE (2026-08-27) — the retry sweep.
  //
  // Separate from the hourly reconciliation, and much faster, because the two
  // answer different questions. Reconciliation asks 'has anything drifted?';
  // this asks 'is a customer still being charged for something they
  // cancelled?', and the backoff schedule that answers it is measured in
  // minutes at first. The sweep itself is cheap: it reads a partial index of
  // unresolved obligations, which on a healthy system is empty.
  if (process.env.BILLING_ADDON_RETRY_ENABLED !== 'false') {
    const { runDependentCancellationRetrySweep } = await import(
      './jobs/dependent-cancellation-retry.job.js'
    );
    const intervalMs = Number.parseInt(
      process.env.BILLING_ADDON_RETRY_INTERVAL_MS ?? '60000',
      10,
    );
    const startupDelayMs =
      Number.parseInt(
        process.env.BILLING_ADDON_RETRY_STARTUP_DELAY_MS ?? '30000',
        10,
      ) + Math.floor(Math.random() * 15000);

    const addonStartupHandle = setTimeout(() => {
      void runBackgroundOperation("billing_addon_retry", () => runDependentCancellationRetrySweep()).catch(() => null);
    }, startupDelayMs);
    if (typeof (addonStartupHandle as { unref?: () => void }).unref === 'function') {
      (addonStartupHandle as { unref?: () => void }).unref!();
    }
    const addonHandle = setInterval(() => {
      void runBackgroundOperation("billing_addon_retry", () => runDependentCancellationRetrySweep()).catch(() => null);
    }, intervalMs);
    if (typeof (addonHandle as { unref?: () => void }).unref === 'function') {
      (addonHandle as { unref?: () => void }).unref!();
    }
    app.addHook('onClose', async () => {
      clearTimeout(addonStartupHandle);
      clearInterval(addonHandle);
    });
    app.log.info({ intervalMs, startupDelayMs }, 'billing_addon_retry.scheduled');
  } else {
    app.log.warn({ reconciler: 'billing_addon_retry' }, 'billing_addon_retry.disabled');
  }

  // BILLING RECONCILIATION (2026-08-27) — the scheduled provider sweep.
  //
  // The manual "Re-check purchases and billing" action only helps a customer
  // who notices. Someone who bought an evidence credit, never received it and
  // concluded the product was broken will not press a button — so the same
  // reconciliation authority is offered to accounts whose stored bindings
  // could need repair, without anyone asking.
  //
  // Delayed and jittered for the same reason the Operations sweep is: an
  // immediate run would put every replica in a rolling deploy onto the same
  // provider at the same moment. The interval is deliberately long — this
  // repairs a rare loss, and a tight loop would spend a provider rate limit
  // learning nothing.
  //
  // Enabled by default: a recovery path that has to be switched on is one that
  // is off in exactly the deployments that need it.
  if (process.env.BILLING_RECONCILER_ENABLED !== "false") {
    const { runBillingReconciliationSweep } = await import(
      "./jobs/billing-reconciliation.job.js"
    );
    const intervalMs = Number.parseInt(
      process.env.BILLING_RECONCILER_INTERVAL_MS ?? "3600000",
      10,
    );
    const startupDelayMs =
      Number.parseInt(
        process.env.BILLING_RECONCILER_STARTUP_DELAY_MS ?? "120000",
        10,
      ) + Math.floor(Math.random() * 60_000);

    const billingStartupHandle = setTimeout(() => {
      void runBackgroundOperation("billing_reconciler", () => runBillingReconciliationSweep()).catch(() => null);
    }, startupDelayMs);
    if (
      typeof (billingStartupHandle as { unref?: () => void }).unref === "function"
    ) {
      (billingStartupHandle as { unref?: () => void }).unref!();
    }
    const billingHandle = setInterval(() => {
      void runBackgroundOperation("billing_reconciler", () => runBillingReconciliationSweep()).catch(() => null);
    }, intervalMs);
    if (typeof (billingHandle as { unref?: () => void }).unref === "function") {
      (billingHandle as { unref?: () => void }).unref!();
    }
    app.addHook("onClose", async () => {
      clearTimeout(billingStartupHandle);
      clearInterval(billingHandle);
    });
    app.log.info(
      { intervalMs, startupDelayMs },
      "billing_reconciler.scheduled",
    );
  } else {
    // A disabled reconciler is a DECISION, and one nobody can see is
    // indistinguishable from a bug.
    app.log.warn({ reconciler: "billing" }, "billing_reconciler.disabled");
  }

  // PLATFORM MAINTENANCE — the scheduled caller of the two cron-secret
  // reconcile routes' work. `POST /v1/ops/reconcile` (runMasterReconcile) and
  // `POST /v1/reliability/reconcile` (reconcileUploads) had no invoker in the
  // deployment, so TTL expiry, the upload reapers, stalled/abandoned upload
  // transitions and the reconcile gauges ran only when someone POSTed them.
  // The sweep calls the SAME functions in-process; each step holds the
  // existing `withLease` lease, so replicas and slow ticks never overlap, and
  // the Safe wrapper never rejects, so a failed tick cannot stop the interval.
  //
  // Delayed and jittered like the sweeps above; enabled by default for the
  // same reason.
  if (process.env.PLATFORM_MAINTENANCE_RECONCILER_ENABLED !== "false") {
    const { runPlatformMaintenanceSweepSafe, PLATFORM_MAINTENANCE_INTERVAL_MS } =
      await import("./jobs/platform-maintenance-reconciliation.job.js");
    const intervalMs = Number.parseInt(
      process.env.PLATFORM_MAINTENANCE_RECONCILER_INTERVAL_MS ??
        String(PLATFORM_MAINTENANCE_INTERVAL_MS),
      10,
    );
    const startupDelayMs =
      Number.parseInt(
        process.env.PLATFORM_MAINTENANCE_RECONCILER_STARTUP_DELAY_MS ?? "60000",
        10,
      ) + Math.floor(Math.random() * 30_000);

    const maintenanceStartupHandle = setTimeout(() => {
      void runBackgroundOperation("platform_maintenance", () => runPlatformMaintenanceSweepSafe({ trigger: "startup" }, { logger: app.log }));
    }, startupDelayMs);
    if (
      typeof (maintenanceStartupHandle as { unref?: () => void }).unref === "function"
    ) {
      (maintenanceStartupHandle as { unref?: () => void }).unref!();
    }
    const maintenanceHandle = setInterval(() => {
      void runBackgroundOperation("platform_maintenance", () => runPlatformMaintenanceSweepSafe({ trigger: "scheduler" }, { logger: app.log }));
    }, intervalMs);
    if (typeof (maintenanceHandle as { unref?: () => void }).unref === "function") {
      (maintenanceHandle as { unref?: () => void }).unref!();
    }
    app.addHook("onClose", async () => {
      clearTimeout(maintenanceStartupHandle);
      clearInterval(maintenanceHandle);
    });
    app.log.info(
      { intervalMs, startupDelayMs },
      "platform_maintenance_reconciler.scheduled",
    );
  } else {
    app.log.warn(
      { reconciler: "platform_maintenance" },
      "platform_maintenance_reconciler.disabled",
    );
  }

  return app;
}