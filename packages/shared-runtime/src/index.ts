/**
 * @proovra/shared-runtime — Prisma-using business logic that
 * both services/api and services/worker import.
 *
 * This package replaces the direct cross-imports between api and
 * worker that violated the service boundary (Phase 31.21 audit).
 *
 * Both hosts MUST call `registerPrisma(prisma)` at process startup
 * before any function from this package is invoked.
 */

export { registerPrisma, getRegisteredPrisma } from "./prisma-registry.js";
// The ONE durable reconciliation-run authority: DB-enforced per-lock-key
// exclusion, a lease, and terminal transitions. Both hosts start runs.
export * from "./reconciliation-run.js";
// THE workspace read-scope authority for the two mixed-ownership models
// (Evidence, Case). It lives here because BOTH hosts read those populations:
// the API for every page, the Worker for org-health refresh, archive-tier
// sweeps and graph reconciliation. A background job that reads a smaller
// population than the page it feeds is the disagreement this ends.
export * from "./workspace-scope.js";
export * from "./case-visibility.js";
// NEW-RG-11-2 — the machine-egress rule, for the API and the Worker alike.
export * from "./machine-egress.js";
// NEW-RG-07-1 — the member permission decision and the creator-authority
// verdict standing credentials answer to, for the API and the Worker alike.
export * from "./standing-creator-authority.js";
// The Search-shaped face of that authority. Every entry point that can
// start a Search reconciliation resolves through it.
export * from "./search-index-reconciliation.js";
// The Operations-shaped face of the SAME run authority. Scheduled discovery of
// a workspace's operational conditions, plus the readiness contract that
// decides whether "workspace operations are clear" may be said at all.
export * from "./workspace-operations-reconciliation.js";

// The External Intake identity a search document carries. Both hosts index
// evidence — the API inline, the Worker from the queue — and both compose the
// same document, so both read these four values through one function.
export * from "./intake-identity-index.js";

// THE ONE incident transition decision, shared by the API and the Worker
// writers so a rule fixed in one cannot keep failing in the other.
export * from "./incident-transition-authority.js";
// THE org-health projection authority. It lived twice — once in the API, once
// in the Worker — and the two computed DIFFERENT pending-report counts because
// only one carried the pipeline-status filter. One implementation, both hosts.
export * from "./org-health-projection.js";
// RG-20 (PRO-G2-01) — THE workspace-anchored trust/governance manifest builder
// behind both the API preview and the Worker verification package.
export * from "./trust-verification-manifests.js";

export * from "./signing/index.js";

export * from "./media-intelligence/index.js";
export * from "./graph/index.js";
export * from "./ops/index.js";
export * from "./notifications/index.js";
// PHASE 12 REMEDIATION §6.1 (2026-08-06) — the ONE seat/member occupancy
// authority, shared by API and worker so their arithmetic cannot diverge.
export * from "./billing/seat-occupancy.js";
// UC-0 (D5) — derived bytes in storage accounting, one query for both hosts.
export * from "./billing/derived-storage.js";
// WS-SCHED / PRO-W1-06 (DEC-04) — the workspace storage reservation of an
// artifact run: one lock key, one "live" predicate, one sum for both hosts.
export * from "./billing/artifact-storage-reservation.js";
// WS-SCHED / PRO-W1-07 — the Worker's re-read of the Evidence Exchange
// entitlement at build claim (pinned against the API engine).
export * from "./billing/exchange-build-entitlement.js";
// AUDIT D-03 — the first issuance of an entitled Free record is not customer
// storage; one measure for both hosts' usage figures.
export * from "./billing/first-issuance-allowance.js";
// The ONE export-package monthly meter writer. Both the API completion route
// and the Worker package builder transition packages to READY, so both meter
// through this one function (the Worker may not import the API).
export * from "./billing/export-package-meter.js";
// EVIDENCE OUTPUT LIFECYCLE (2026-09-29) — the ONE commercial lifecycle reader,
// so the worker's issuance gates and the API's paid gates read the same state.
export * from "./billing/commercial-lifecycle.js";
// INTERNAL PLAN GRANT — the one reader of an account's active grant.
export * from "./billing/internal-plan-grant.js";
// RG-13 — the ONE packaging-entitlement decision and per-use quota meter,
// shared so the Worker's sweeps ask the same rule as the API's engine.
export * from "./billing/entitlement-decision.js";
// PHASE 12 CORRECTIVE PASS §4 (SEC-004, 2026-08-06) — the ONE secrets
// authority. It lived in services/api, so the Worker could not use it and the
// two processes of one deployment could resolve secrets from different
// stores. Both now call the same `initSecretsAuthority` and report the same
// readiness contract.
export * from "./config/secrets-authority.js";
export * from "./config/secrets-recording-provider.js";
export * from "./config/deployment-environment.js";
export * from "./config/test-stack-isolation.js";
export * from "./config/isolation-facts.js";

// THE evidence analysis revision — the one server-owned answer to
// "has anything that can affect this Copilot operation changed since the
// operator selected this evidence?". It lives here rather than in
// @proovra/shared precisely because the browser bundle cannot import this
// package: a client may CARRY a revision and may never compute one.
export * from "./evidence-analysis-revision.js";

// EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — the ONE physical evidence
// destruction executor. It lives here, not in either service, because BOTH had
// their own: four independent destroyers, two of which certified destructions
// they never performed. Every trigger in both processes now calls this.
// THE ONE custody serialization authority (append + chain evaluation). The API,
// the Worker and the destruction executor each carried their own appender.
export * from "./custody/custody-chain.js";
// THE ONE platform audit chain library + append (was byte-identical copies in
// the API and the Worker).
export * from "./audit/admin-audit-chain.js";
// W4 (PRA-B-07/08/09) — the one recorded chain verifier (scheduled FULL runs in
// the worker, the console's on-demand check in the API).
export { RECOVERED_WORK_TYPES } from "./reconciliation-run.js";
export * from "./audit/admin-audit-chain-verification.js";
// THE evidence reservation authority: live window, counted records, expired
// reservations, and the one release (API discard + Worker sweep).
export * from "./evidence-reservation/reservation.js";
export * from "./governance/effective-legal-hold.js";
// ET-CUS-03 — legal-hold coverage on the custody chain (command + sweep).
export * from "./governance/legal-hold-custody.js";
export * from "./evidence-destruction/executor.js";
export * from "./evidence-destruction/version-port.js";
export * from "./evidence-destruction/approval.js";
export * from "./evidence-destruction/tombstone-classification.js";
export * from "./evidence-destruction/reconcile-destroyed-derivatives.js";

// UC-0 — THE provenance-chain projection and the public Verify acquisition
// projection. One implementation for the API (Verify, /v1/provenance) and the
// Worker (verification package); both used to carry their own copy.
export * from "./capture-trust/provenance-chain.js";
export * from "./capture-trust/public-acquisition.js";

// ADM-002 / ADM-004 / ADM-007 / ADM-008 — THE control-plane population
// authority. "Which rows is a platform-wide count actually about?" was answered
// differently in every place the Platform Admin console asked it; this is the
// one place it is answered now. Pure Prisma `where` fragments — no I/O, no
// authorization, no commercial truth (that stays with resolveCommercialContext
// and resolveEnterpriseContract).
export * from "./control-plane-population.js";

// ET-SM-07 — THE integrity-recheck authority: scope, due selection, the claim,
// the record of every attempt, on-demand requests and the presented state.
export * from "./integrity-recheck/authority.js";
export * from "./scheduled-sweep-health.js";
export * from "./verification-share/authority.js";
export * from "./verification-share/canonical-identity.js";
export * from "./evidence-retention/object-retention.js";
export * from "./evidence-retention/policy-binding.js";
// UC-ARCH-006 — THE integrity digest rules (composite / manifest / stream SHA-256).
export * from "./integrity/digest.js";
