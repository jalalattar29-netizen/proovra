/**
 * THE OPERATIONS REMEDIATION REGISTRY.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS IS
 * ---------------------------------------------------------------------------
 * ONE server-owned table mapping a canonical incident identity to what an
 * operator may actually DO about it. It is the only place in the product that
 * answers "is there an action here, and who may take it" — the API projects
 * from it, the executor dispatches from it, and the browser renders what the
 * projection returned.
 *
 * The alternative, which this exists to prevent, is an incident-type switch in
 * the route, a second one in the page, a third in the inspector and a fourth
 * in the tests — four copies of an authorization decision, drifting.
 *
 * ---------------------------------------------------------------------------
 * THE CLIENT IS NOT AN AUTHORITY
 * ---------------------------------------------------------------------------
 * `resolveRemediations` returns actions that are ALREADY authorized and
 * eligible for this caller, this workspace and this incident snapshot. The
 * browser never reconstructs eligibility from a label, a severity, a plan name
 * or a workspace name — it has no input that would let it.
 *
 * Executing still re-checks. A projection is a convenience; it is not a
 * permission, and a caller who posts an action id they were never offered is
 * refused by the same predicate that declined to offer it.
 *
 * ---------------------------------------------------------------------------
 * FAIL CLOSED
 * ---------------------------------------------------------------------------
 * An incident type absent from this table yields NO actions. Adding a new
 * `IncidentCategory` without adding a disposition here does not silently
 * inherit somebody else's remediation — it produces an incident an operator
 * can read and cannot act on, which is the safe direction to be wrong in.
 */

import {
  otsBlocksPublication,
  parseOtsBudgetExhaustedFingerprint,
  resolveRecordOtsAnchoring,
  type OtsAnchoringRecord,
} from "@proovra/shared";
import type { IncidentCategory } from "@proovra/shared";
import { resolveConditionSource } from "@proovra/shared-runtime";


// ===========================================================================
// VOCABULARY
// ===========================================================================

/**
 * What the product is prepared to do about a class of condition.
 *
 * Every incident type carries exactly one of these. "We have not decided" is
 * not a value — an undecided type is absent from the table and therefore
 * offers nothing.
 */
export const REMEDIATION_DISPOSITIONS = [
  /** A real, domain-authorized action exists and may be executed from here. */
  "DIRECT_REMEDIATION",
  /** The fix lives on another authorized surface; Operations links to it. */
  "SAFE_DEEP_LINK",
  /** Nothing the tenant can do. Say so plainly rather than offer a control. */
  "READ_ONLY_GUIDANCE",
  /**
   * A remediation is imaginable and CANNOT be built safely. Recorded by name
   * so the absence is a decision on the record rather than an oversight.
   */
  "NO_SAFE_REMEDIATION_AUTHORITY",
] as const;
export type RemediationDisposition =
  (typeof REMEDIATION_DISPOSITIONS)[number];

/** Stable ids. The browser posts these; they never change meaning. */
export const REMEDIATION_ACTION_IDS = [
  "ots.resume_anchoring",
  "report.regenerate_artifacts",
  "report.supersede_failed_generation",
] as const;
export type RemediationActionId = (typeof REMEDIATION_ACTION_IDS)[number];

/** Which canonical permission the executor demands. */
/**
 * WHICH PERMISSION AUTHORIZES A REMEDIATION.
 *
 * The DOMAIN's own, never a generic Operations one. This is not a preference:
 * `packages/shared/src/permissions.ts` states it as a rule, under
 * "WHAT IS DELIBERATELY ABSENT" —
 *
 *   "There is no `operations.retry`. Retrying a report, re-anchoring a record
 *    or re-sending a message is a DOMAIN action, authorized by that domain's
 *    own permission (`evidence.generate_report`, …). Operations may link to
 *    it; it does not acquire the right to perform it. A generic retry
 *    permission would be Operations quietly becoming a second authority over
 *    every domain it displays."
 *
 * Re-anchoring is named in that sentence. So the earlier mapping — OTS behind
 * `operations.acknowledge` — was wrong twice over: it used an Operations
 * permission for a domain action, and it used the WEAKEST one, so anybody who
 * could say "I've seen this" could also spend real work and change the
 * record's proof state.
 *
 * `operations.view` is still required to reach the route at all, so the
 * effective rule is: be an operator here AND hold the domain right.
 */
export type RemediationPermission =
  | "evidence.publish_verify"
  | "evidence.generate_report";

/**
 * How the caller learns what happened.
 *
 * `QUEUED` is the one that matters. Asynchronous work that reports itself as
 * completed is the single most misleading thing an operations surface can do,
 * so accepted-and-queued is a distinct terminal answer to the REQUEST even
 * though the WORK has not finished.
 */
export const REMEDIATION_RESULTS = [
  "QUEUED",
  "ALREADY_IN_PROGRESS",
  "ALREADY_SATISFIED",
  "REFUSED",
  "NOT_ELIGIBLE",
  "QUEUE_UNAVAILABLE",
  "FAILED",
] as const;
export type RemediationResult = (typeof REMEDIATION_RESULTS)[number];

/**
 * THE AUDIT OUTCOME OF A REMEDIATION ANSWER (ET-REC-07, 2026-09-29) — one
 * mapping for the workspace and the platform paths.
 *
 * They disagreed: the platform path recorded "success" for NOT_ELIGIBLE,
 * REFUSED and QUEUE_UNAVAILABLE, and the workspace path recorded
 * ALREADY_SATISFIED / ALREADY_IN_PROGRESS as "error". The result code was in
 * metadata, but the outcome column an access review filters on was wrong.
 *
 *   success — the intent is met or being met (queued, already running,
 *             already satisfied);
 *   denied  — we said no (refused, not eligible);
 *   error   — the work could not be accepted (queue unavailable, failed).
 */
export function remediationAuditOutcome(result: RemediationResult): "success" | "denied" | "error" {
  switch (result) {
    case "QUEUED":
    case "ALREADY_IN_PROGRESS":
    case "ALREADY_SATISFIED":
      return "success";
    case "REFUSED":
    case "NOT_ELIGIBLE":
      return "denied";
    case "QUEUE_UNAVAILABLE":
    case "FAILED":
      return "error";
  }
}

// ===========================================================================
// DESCRIPTORS
// ===========================================================================

export type RemediationAction = {
  actionId: RemediationActionId;
  /** Operator-facing. Never a verb the product cannot honour — see TSA. */
  label: string;
  description: string;
  permission: RemediationPermission;
  /** Confirm before executing? Reserved for actions that spend real work. */
  confirm: boolean;
  /** Asynchronous work reports QUEUED, never a completion. */
  async: boolean;
  /** The canonical audit family the executor appends under. */
  auditFamily: string;
  /**
   * An Operations capability required IN ADDITION to `operations.view` and the
   * domain permission — for actions that override a decision the pipeline
   * made (superseding an exhausted failure), not merely request work.
   */
  operatorPermission?: "operations.resolve";
  /** The operator must state why; the reason is audited. */
  requiresReason?: boolean;
  /**
   * What the browser should re-read once the request settles. The queue and
   * the summary are always refreshed; the detail carries the timeline.
   */
  refresh: ReadonlyArray<"queue" | "summary" | "detail">;
};

export type RemediationDeepLink = {
  /** In-product destination. Relative; never a platform-admin console. */
  href: string;
  label: string;
  /**
   * OPS-031 — the link names the condition's OWN record. When the condition
   * carries a related evidence id, the projection appends it (`/evidence/<id>`)
   * so the reader lands on the record, not on a library to search through.
   */
  recordScoped?: boolean;
  /**
   * OPS-031 — the Evidence detail TAB that owns the fix: Artifacts for a
   * report, package or package denial; Integrity for a timestamp, anchor or
   * storage-protection condition. Appended as `?tab=` with the record id.
   */
  recordTab?: "artifacts" | "integrity";
  /**
   * The CANONICAL PERMISSION the destination requires, in the vocabulary
   * `evaluateMemberAccess` already evaluates. A capability-key gate here would
   * need a second mapping maintained beside the permission model, and the two
   * would drift.
   *
   * A link the reader cannot open is the defect this redesign removed from the
   * page header, so the projection WITHHOLDS it rather than rendering a
   * control that resolves to a refusal.
   */
  requiredPermission: string | null;
};

export type RemediationEntry = {
  disposition: RemediationDisposition;
  /** Present only for DIRECT_REMEDIATION. */
  action?: RemediationAction;
  /** A second, stronger action for the same condition (operator override). */
  secondaryAction?: RemediationAction;
  /** Present for SAFE_DEEP_LINK, and permitted alongside a direct action. */
  deepLink?: RemediationDeepLink;
  /** Shown when there is nothing to do, or nothing safe to do. */
  guidance?: string;
  /** Why no safe authority exists. Required for NO_SAFE_REMEDIATION_AUTHORITY. */
  unsafeReason?: string;
};

// ===========================================================================
// THE ACTIONS
// ===========================================================================

const RESUME_OTS: RemediationAction = {
  actionId: "ots.resume_anchoring",
  label: "Resume OTS anchoring",
  description:
    "Re-runs the OpenTimestamps upgrade for this record. Anchoring completes on Bitcoin's schedule, not ours, so this asks the pipeline to try again — it cannot make an anchor appear.",
  permission: "evidence.publish_verify",
  confirm: false,
  async: true,
  auditFamily: "ots.upgrade",
  refresh: ["queue", "summary", "detail"],
};

const REGENERATE_ARTIFACTS: RemediationAction = {
  actionId: "report.regenerate_artifacts",
  label: "Recover report or package",
  description:
    "Rebuilds exactly what is missing or failed for this record: only the verification package when the report exists (built from the stored report after its hash is verified), or the report and its package together when there is no report. Existing versions are never replaced.",
  permission: "evidence.generate_report",
  confirm: true,
  async: true,
  auditFamily: "report.generation",
  refresh: ["queue", "summary", "detail"],
};

/**
 * D3 — the ONE path out of an exhausted technical failure.
 *
 * After the retry budget is spent, the customer is told the issue was routed
 * here and is offered no button: another click would only collapse onto the
 * failed request. An operator who can resolve conditions in this workspace,
 * AND holds the domain permission, may start a NEW request identity beside the
 * failed one, stating why. It never overrides an integrity failure, a legal
 * hold, a workspace restriction or tenancy — the writer supersedes only a
 * TECHNICAL terminal, and the worker re-checks everything at claim time.
 */
const SUPERSEDE_FAILED_GENERATION: RemediationAction = {
  actionId: "report.supersede_failed_generation",
  label: "Retry after exhausted failure",
  description:
    "Automatic retries for this record's report or package were exhausted. This starts a new, audited attempt beside the failed one, which is kept as history. It does not override integrity checks, legal holds or workspace restrictions.",
  permission: "evidence.generate_report",
  operatorPermission: "operations.resolve",
  requiresReason: true,
  confirm: true,
  async: true,
  auditFamily: "report.generation",
  refresh: ["queue", "summary", "detail"],
};

// ===========================================================================
// THE TABLE
// ===========================================================================

/**
 * Evidence-integrity conditions are keyed per RECORD, and the two classes have
 * opposite dispositions — which is the clearest possible demonstration that
 * disposition is a property of the CONDITION and not of its category.
 */
/**
 * GOVERNANCE CLOSURE (2026-09-09) — the two OTS RECOVERY conditions get their
 * own guidance instead of the category fallback.
 *
 * They were never actionless: `entryForIncident` falls through to
 * `CATEGORY_ENTRIES.EVIDENCE_INTEGRITY`, so both already returned
 * READ_ONLY_GUIDANCE with a deep link. What they inherited was the GENERIC
 * sentence — "open the record to see which proof is missing" — and for these
 * two that is the wrong thing to tell an operator.
 *
 * Nothing is missing that the platform is not already repairing. A stalled
 * initialization is picked up by the scheduled lifecycle-recovery sweep; an
 * aged PENDING anchor is still inside the 30-day upgrade budget and the ladder
 * is still running. Sending someone to hunt for a missing proof invites a
 * manual "fix" for a condition that resolves itself, and the only manual fix
 * available for a timestamp would be the one thing this platform must never do.
 *
 * So both are stated as what they are: automatic, in progress, no action
 * required. Neither offers an action, because offering one would be a lie.
 */
export type IntegrityClass =
  | "tsa_failure"
  // PRA-D-04 — the two other stored-FAILED timestamp facts, each its own class.
  | "tsa_not_validated"
  | "tsa_validation_failed"
  | "ots_failure"
  | "ots_pending_aged"
  | "ots_initialization_stalled";

// Reader-facing (web and mobile show it): no column names, CLI names or
// protocol fields. The engineering rationale lives in the TSA repair runbook.
const TSA_UNSAFE_REASON =
  "A trusted timestamp proves when a record existed. Requesting a new one now would date the record later than it really is, so the timestamp authority is never contacted again for finalized evidence. If a timestamp reply was received at finalization, support can validate that kept reply; nothing is requested again.";

const OTS_PROOF_INVALID_GUIDANCE =
  "The recorded OpenTimestamps proof does not match this record or could not be read, so re-running anchoring cannot repair it and none is offered. The evidence, its signature and its RFC 3161 timestamp are unaffected; the record is reported without a Bitcoin anchor.";

const INTEGRITY_ENTRIES: Readonly<Record<IntegrityClass, RemediationEntry>> =
  Object.freeze({
    ots_failure: {
      disposition: "DIRECT_REMEDIATION",
      action: RESUME_OTS,
      deepLink: {
        href: "/evidence",
        label: "Open evidence record",
        requiredPermission: "evidence.read",
        recordScoped: true,
        recordTab: "integrity",
      },
    },
    ots_initialization_stalled: {
      disposition: "READ_ONLY_GUIDANCE",
      guidance:
        "OpenTimestamps initialization has not started successfully for this record. PROOVRA retries this automatically on a scheduled sweep; no manual timestamp creation is required and none is offered. The evidence, its signature and its RFC 3161 timestamp are unaffected.",
      deepLink: {
        href: "/evidence",
        label: "Open evidence record",
        requiredPermission: "evidence.read",
        recordScoped: true,
        recordTab: "integrity",
      },
    },
    ots_pending_aged: {
      disposition: "READ_ONLY_GUIDANCE",
      guidance:
        "OpenTimestamps anchoring is taking longer than expected. Bitcoin anchoring is inherently slow and the upgrade ladder is still running inside its budget, so this resolves on its own. No manual action is available and none is required.",
      deepLink: {
        href: "/evidence",
        label: "Open evidence record",
        requiredPermission: "evidence.read",
        recordScoped: true,
        recordTab: "integrity",
      },
    },
    // PRA-D-04 — a kept token that was never validated. The same disposition
    // as every timestamp class (the authority is never contacted again); the
    // guidance names the one thing that can change it.
    tsa_not_validated: {
      disposition: "NO_SAFE_REMEDIATION_AUTHORITY",
      unsafeReason: TSA_UNSAFE_REASON,
      guidance:
        "The timestamp authority's reply for this record was received and kept, but it was never validated, so it is not presented as a trusted timestamp. The authority is never contacted again for a finalized record. Once timestamp trust is configured, an operator can validate the kept reply; nothing is requested again. The record remains valid evidence.",
      deepLink: {
        href: "/evidence",
        label: "Open evidence record",
        requiredPermission: "evidence.read",
        recordScoped: true,
        recordTab: "integrity",
      },
    },
    // PRA-D-04 — a kept token whose validation was refused.
    tsa_validation_failed: {
      disposition: "NO_SAFE_REMEDIATION_AUTHORITY",
      unsafeReason: TSA_UNSAFE_REASON,
      guidance:
        "The timestamp authority's reply for this record was kept, and its validation was refused, so it is not presented as a trusted timestamp. The authority is never contacted again for a finalized record, and a refused reply is not re-presented as valid. The record remains valid evidence; support can investigate why validation failed.",
      deepLink: {
        href: "/evidence",
        label: "Open evidence record",
        requiredPermission: "evidence.read",
        recordScoped: true,
        recordTab: "integrity",
      },
    },
    tsa_failure: {
      disposition: "NO_SAFE_REMEDIATION_AUTHORITY",
      unsafeReason: TSA_UNSAFE_REASON,
      guidance:
        // Evidence-output incident (2026-10-05): the old copy said the timestamp
        // "could not be obtained" and "cannot be corrected" for EVERY failure.
        // When the authority answered and only validation failed (e.g. no trust
        // anchor configured), the reply is kept and the operator CLI can validate
        // that kept token once trust is configured — still never re-contacting
        // the authority. Both cases are stated; neither is promised away.
        "This record's RFC 3161 timestamp was not validated when it was finalized, so it is not presented as a trusted timestamp. The timestamp authority is never contacted again for a finalized record. If the authority's reply was kept and only its validation failed (for example, no trust anchor was configured), an operator can validate that kept reply once timestamp trust is configured. If no reply was received, a timestamp cannot be added after the fact. The record remains valid evidence either way.",
      deepLink: {
        href: "/evidence",
        label: "Open evidence record",
        requiredPermission: "evidence.read",
        recordScoped: true,
        recordTab: "integrity",
      },
    },
  });

/**
 * Category-level dispositions.
 *
 * TOTAL over `IncidentCategory`: TypeScript will not compile a new category
 * into the enum without an entry here, which is what makes "fail closed" a
 * property of the build rather than of somebody remembering.
 */
const CATEGORY_ENTRIES: Readonly<Record<IncidentCategory, RemediationEntry>> =
  Object.freeze({
    EVIDENCE_INTEGRITY: {
      // Overridden per integrity class above; this is the fallback for an
      // integrity condition whose fingerprint we cannot parse.
      disposition: "READ_ONLY_GUIDANCE",
      guidance:
        "This record has an unresolved integrity condition. Open the record to see which proof is missing.",
      deepLink: {
        href: "/evidence",
        label: "Open evidence record",
        requiredPermission: "evidence.read",
        recordScoped: true,
        recordTab: "integrity",
      },
    },
    REPORT: {
      disposition: "DIRECT_REMEDIATION",
      action: REGENERATE_ARTIFACTS,
      secondaryAction: SUPERSEDE_FAILED_GENERATION,
    },
    PACKAGE: {
      // The SAME action: the server decides what the record needs (the
      // package alone beside an existing report), so there is still one
      // recovery button, and it never mints a report to get a package.
      disposition: "DIRECT_REMEDIATION",
      action: REGENERATE_ARTIFACTS,
      secondaryAction: SUPERSEDE_FAILED_GENERATION,
    },
    UPLOAD: {
      disposition: "SAFE_DEEP_LINK",
      deepLink: {
        href: "/evidence",
        label: "Open evidence library",
        requiredPermission: "evidence.read",
      },
      guidance: "A capture or upload did not complete. Re-capture from the record.",
    },
    WEBHOOK: {
      disposition: "SAFE_DEEP_LINK",
      deepLink: {
        href: "/integrations",
        label: "Open integrations",
        requiredPermission: "integration.webhook.manage",
      },
      guidance:
        "A webhook delivery failed. The integrations surface owns delivery history and its own retry.",
    },
    INTEGRATION: {
      disposition: "SAFE_DEEP_LINK",
      deepLink: {
        href: "/integrations",
        label: "Open integrations",
        requiredPermission: "integration.webhook.manage",
      },
      guidance: "An integration reported a failure. Its own surface owns the retry.",
    },
    COMMUNICATIONS: {
      disposition: "SAFE_DEEP_LINK",
      deepLink: {
        href: "/communications",
        label: "Open communications",
        requiredPermission: null,
      },
      guidance: "A message could not be delivered. Delivery history lives with the message.",
    },
    GOVERNANCE: {
      disposition: "SAFE_DEEP_LINK",
      deepLink: {
        href: "/governance",
        label: "Open governance",
        requiredPermission: "governance.policy.read",
      },
      guidance: "A governance condition needs review on the governance surface.",
    },
    IDENTITY_SECURITY: {
      // Security Center is the canonical authority for these. Operations
      // SHOWS the condition and never adjudicates it — two surfaces deciding
      // one security posture is worse than one surface being incomplete.
      disposition: "SAFE_DEEP_LINK",
      deepLink: {
        href: "/security-center",
        label: "Open Security Center",
        requiredPermission: "audit.read",
      },
      guidance:
        "Security Center owns this condition. Operations shows it so the workspace's unresolved work is in one place.",
    },
    STORAGE: {
      disposition: "READ_ONLY_GUIDANCE",
      guidance:
        "Storage reported a fault. This is platform infrastructure — no workspace action will change it, and it is being handled by the platform.",
    },
    DATABASE: {
      disposition: "READ_ONLY_GUIDANCE",
      guidance:
        "A database fault was recorded. This is platform infrastructure and needs no workspace action.",
    },
    WORKER: {
      disposition: "READ_ONLY_GUIDANCE",
      guidance:
        "Background processing reported a fault. The platform owns the queue; the affected records recover when it does.",
    },
    AI: {
      disposition: "READ_ONLY_GUIDANCE",
      guidance:
        "An AI-assisted step did not complete. Nothing evidential depends on it, and the record is unaffected.",
    },
    RECONCILIATION: {
      disposition: "READ_ONLY_GUIDANCE",
      guidance:
        "A reconciliation sweep reported a discrepancy. It re-runs on its own schedule.",
    },
  });

// ===========================================================================
// SOURCE-KEYED ENTRIES (OPS-031)
// ===========================================================================

const EVIDENCE_ARTIFACTS_LINK: RemediationDeepLink = {
  href: "/evidence",
  label: "Open the record's artifacts",
  requiredPermission: "evidence.read",
  recordScoped: true,
  recordTab: "artifacts",
};

const EVIDENCE_INTEGRITY_LINK: RemediationDeepLink = {
  href: "/evidence",
  label: "Open the record's integrity",
  requiredPermission: "evidence.read",
  recordScoped: true,
  recordTab: "integrity",
};

/**
 * OPS-031 — GUIDANCE BELONGS TO THE SOURCE, NOT TO ITS CATEGORY.
 *
 * Twenty-odd sources write fourteen categories, and the category table above
 * told each of them its NEIGHBOUR's story: a personal storage add-on that is
 * still billing was "platform infrastructure — no workspace action will change
 * it" (category STORAGE); a review backlog was "background processing reported
 * a fault" (category WORKER); a report backlog with no record offered a
 * per-record Recover button the executor then refused; an intake link that
 * never reached its recipient told the operator to "re-capture from the
 * record". Each entry here names the surface that OWNS the source and what
 * closes the condition. The category table remains only as the fallback for a
 * source with no entry, and the coverage test pins which sources fall back.
 */
const SOURCE_ENTRIES: Readonly<Record<string, RemediationEntry>> = Object.freeze({
  "billing.dependent_cancellation_failed": {
    disposition: "SAFE_DEEP_LINK",
    // The EXACT canonical surface: the payer's Personal billing account (where
    // self-service add-ons bill) at its action-required card. Withheld from
    // anybody without billing.manage, who sees the guidance only.
    deepLink: { href: "/billing?workspace=personal#billing-action-required", label: "Open Billing", requiredPermission: "billing.manage" },
    guidance:
      "Billing owns this. The payment provider has not yet confirmed that this storage add-on is stopped, so it may still be charging. PROOVRA retries automatically. Only the person who pays for the add-on can act: from their Billing page they can retry stopping it now or contact support. This closes on its own when the provider confirms the add-on is stopped; it cannot be closed by hand while the add-on may still be charging.",
  },
  "pipeline.report_generation_failed": {
    disposition: "DIRECT_REMEDIATION",
    action: REGENERATE_ARTIFACTS,
    secondaryAction: SUPERSEDE_FAILED_GENERATION,
    deepLink: EVIDENCE_ARTIFACTS_LINK,
  },
  "pipeline.package_generation_failed": {
    disposition: "DIRECT_REMEDIATION",
    action: REGENERATE_ARTIFACTS,
    secondaryAction: SUPERSEDE_FAILED_GENERATION,
    deepLink: EVIDENCE_ARTIFACTS_LINK,
  },
  "pipeline.package_generation_denied": {
    disposition: "SAFE_DEEP_LINK",
    deepLink: EVIDENCE_ARTIFACTS_LINK,
    guidance:
      "This record's governance (for example a legal hold, a destruction review or unresolved storage drift) does not allow a verification package to be built. The record's governance panel shows which. This closes when the record becomes eligible or a package exists.",
  },
  "pipeline.report_backlog": {
    disposition: "READ_ONLY_GUIDANCE",
    deepLink: { href: "/evidence", label: "Open evidence library", requiredPermission: "evidence.read" },
    guidance:
      "More reports are waiting to be generated than the backlog threshold. They are processed in order; this closes when the waiting count falls below the threshold.",
  },
  "pipeline.package_backlog": {
    disposition: "READ_ONLY_GUIDANCE",
    deepLink: { href: "/evidence", label: "Open evidence library", requiredPermission: "evidence.read" },
    guidance:
      "More verification packages are waiting to be built than the backlog threshold. They are processed in order; this closes when the waiting count falls below the threshold.",
  },
  "pipeline.signed_without_report_aged": {
    disposition: "SAFE_DEEP_LINK",
    deepLink: { href: "/evidence", label: "Open evidence library", requiredPermission: "evidence.read" },
    guidance:
      "Signed records have gone longer than expected without a report. Generate their reports from the records; this closes when the count falls below the threshold.",
  },
  "review.stale_workflows": {
    disposition: "SAFE_DEEP_LINK",
    deepLink: { href: "/review", label: "Open Review", requiredPermission: "review.decide" },
    guidance:
      "Reviews have been waiting longer than the review window. Assign or complete them in Review; this closes when the waiting count falls below the threshold.",
  },
  "review.escalation": {
    disposition: "SAFE_DEEP_LINK",
    deepLink: { href: "/reviewer-ops/sla?section=escalations", label: "Open escalations in Monitoring", requiredPermission: "review.decide" },
    guidance:
      "A review was escalated. The escalation is handled in Monitoring → Escalations: this condition closes as soon as that escalation is resolved or suppressed there, or when the review is finished. While the escalation is active it cannot be resolved or suppressed here. Closing it never decides the review or approves evidence.",
  },
  "coordination.backlog_stale": {
    disposition: "READ_ONLY_GUIDANCE",
    guidance:
      "Comments and annotations have stayed unresolved longer than the coordination window. Resolve them on their records and cases; this closes when the unresolved count falls below the threshold.",
  },
  "governance.retention_unverified": {
    disposition: "READ_ONLY_GUIDANCE",
    guidance:
      "Storage could not confirm this record's retention completely and consistently, so the record is kept and will not be purged. Check the stored versions of the record's objects and their retention dates; this closes when an operator records the investigation.",
  },
  "governance.archive_restore_failed": {
    disposition: "READ_ONLY_GUIDANCE",
    guidance:
      "A restore from the retention archive stopped because a stored object or digest did not verify. The record stays archived and nothing partial was activated. Investigate the stored versions before requesting the restore again.",
  },
  "storage.immutable_drift": {
    disposition: "SAFE_DEEP_LINK",
    deepLink: EVIDENCE_INTEGRITY_LINK,
    guidance:
      "The immutable-storage protection on this record's stored object did not match its retention or legal-hold state at the last reconciliation. The platform reconciler re-checks it; this closes when a reconciliation finds the protection in place. Packages for the record are withheld until then.",
  },
  "identity.idp_outage": {
    disposition: "SAFE_DEEP_LINK",
    deepLink: { href: "/security-center/sso/health", label: "Open SSO health", requiredPermission: "identity.sso.read" },
    guidance:
      "Sign-ins through this identity provider have been failing. This closes on the first successful sign-in through it.",
  },
  // NOT AN INTAKE-LINK DELIVERY (2026-10-14). Every producer of this source is
  // the upload service failing to start or resume an upload session — nothing
  // in the product records an intake link failing to reach a recipient — so the
  // guidance says what happened, and no Intake Links action is offered.
  "intake.delivery_failed": {
    disposition: "READ_ONLY_GUIDANCE",
    guidance:
      "The upload service failed while starting or resuming an upload. The person uploading saw an error at the time and can try again; nothing needs to be done here unless it keeps happening, in which case contact support.",
  },
  // History from the old per-workspace upload-session bridge (2026-10-14):
  // it named no upload and confirmed no stall, so it offers no repair and no
  // link — only what it is and where a real stall appears.
  "capture.legacy_upload_session_signal": {
    disposition: "READ_ONLY_GUIDANCE",
    guidance:
      "This is history recorded by an earlier version of Operations. There is nothing to repair here. Uploads are now checked one at a time, and a genuinely stalled upload appears as its own condition.",
  },
  // ONE stalled upload (2026-10-14): its own record, where the upload is.
  "capture.upload_stalled": {
    disposition: "SAFE_DEEP_LINK",
    deepLink: {
      href: "/evidence",
      label: "Open the record",
      requiredPermission: "evidence.read",
      recordScoped: true,
    },
    guidance:
      "No upload progress has been recorded for this record past the inactivity threshold. The person uploading can resume it; an upload that is not resumed is closed as abandoned. This closes on its own when the upload completes, is resumed or abandoned, or the record is finalized or deleted.",
  },
  "integration.webhook_destination_disabled": {
    disposition: "SAFE_DEEP_LINK",
    deepLink: {
      href: "/operations/automation",
      label: "Open Automation",
      requiredPermission: "integration.webhook.manage",
    },
    guidance:
      "Automation stopped delivering to this webhook destination after repeated failed deliveries. Fix the receiving endpoint, then re-enable the destination in Automation; this closes when the destination is enabled again.",
  },
  "search.indexing_failure": {
    disposition: "READ_ONLY_GUIDANCE",
    guidance:
      "Search indexing for this workspace is failing or behind. Records are unaffected; search results may be incomplete until indexing catches up, which the platform retries automatically.",
  },
});

/** Every source with its own entry — for the coverage gate. */
export function sourceKeyedRemediationIds(): ReadonlyArray<string> {
  return Object.keys(SOURCE_ENTRIES);
}

// ===========================================================================
// RESOLUTION
// ===========================================================================

/** Parse an evidence-integrity fingerprint back into its class, or null. */
export function integrityClassOf(fingerprint: string): IntegrityClass | null {
  const colon = fingerprint.indexOf(":");
  if (colon < 1) return null;
  const head = fingerprint.slice(0, colon);
  return head === "tsa_failure" ||
    head === "tsa_not_validated" ||
    head === "tsa_validation_failed" ||
    head === "ots_failure" ||
    head === "ots_pending_aged" ||
    head === "ots_initialization_stalled"
    ? head
    : null;
}

/** The registry entry governing one incident. Never throws; never guesses. */
export function entryForIncident(input: {
  /** OPS-031 — the declared source; resolved from the fingerprint when absent. */
  sourceId?: string | null;
  category: string;
  fingerprint: string;
}): RemediationEntry | null {
  if (input.category === "EVIDENCE_INTEGRITY") {
    const cls = integrityClassOf(input.fingerprint);
    if (cls) return INTEGRITY_ENTRIES[cls];
  }
  // ET-REC-02 — the Worker's OTS budget-exhausted bridge is category WORKER,
  // whose generic guidance says records "recover when it does" — false for a
  // terminal state. It is an OTS failure of one record, and gets that entry.
  if (parseOtsBudgetExhaustedFingerprint(input.fingerprint)) return INTEGRITY_ENTRIES.ots_failure;
  // The SOURCE, by its declared id or — for a row written before the column
  // existed — by the same fingerprint resolution the lifecycle uses.
  const resolved = resolveConditionSource({
    sourceId: input.sourceId ?? null,
    category: input.category,
    fingerprint: input.fingerprint,
  });
  if (resolved.match !== "UNREGISTERED") {
    // A source NOTHING produces is not an operational capability: it offers no
    // action and no deep link, and never inherits its category's remediation.
    if (resolved.lifecycle.discoveryState === "NOT_YET_DISCOVERED") return null;
    const bySource = SOURCE_ENTRIES[resolved.lifecycle.sourceId];
    if (bySource) return bySource;
  }
  const entry = (
    CATEGORY_ENTRIES as Record<string, RemediationEntry | undefined>
  )[input.category];
  // An unregistered category offers NOTHING rather than inheriting a
  // neighbour's remediation.
  return entry ?? null;
}

const ACCOUNT_SECURITY_ENTRY: RemediationEntry = {
  disposition: "SAFE_DEEP_LINK",
  deepLink: { href: "/settings#security", label: "Open account security", requiredPermission: null },
  guidance: "Review your own sign-in methods, sessions and recent security activity. This condition is recorded for the workspace and may include other members; opening your account security does not resolve it.",
};
const SECURITY_ADMIN_UNAVAILABLE_GUIDANCE =
  "Workspace identity administration is not available in this workspace. Review the condition history here; changing your own account security does not change the workspace's identity-provider configuration.";

export type RemediationContext = {
  /** Same Enterprise workspace and capability authority as the destination page. */
  workspaceSecurityAvailable?: boolean;
  /**
   * ET-REC-06 — facts about the affected record the static entry cannot
   * know. (2026-10-13) The record's OTS columns, resolved through the ONE
   * state authority: a permanently invalid proof (malformed, digest mismatch,
   * unsupported operation, invalid attestation) is never offered "Resume OTS
   * anchoring" — no re-run can repair it.
   */
  record?: (OtsAnchoringRecord & {
    otsStatus: string | null;
    otsFailureReason: string | null;
    /**
     * What the record's OWN output decision (`resolveEvidenceOutputActions`)
     * allows for its report/package:
     *   SUPERSEDE — an exhausted TECHNICAL terminal: only the supersession can
     *               move it (a plain recovery would collapse onto the terminal);
     *   RECOVER   — the plain recovery would run;
     *   NONE      — nothing would run (not entitled, restricted, in progress,
     *               or nothing missing): neither action is offered.
     * Null or absent when the record's outputs were not read; both stay offered.
     */
    outputRecovery?: "SUPERSEDE" | "RECOVER" | "NONE" | null;
  }) | null;
  /** Server-resolved permissions for THIS caller in THIS workspace. */
  can: (permission: RemediationPermission) => boolean;
/** Server-resolved permission check for deep-link destinations. */
  hasPermission: (permission: string) => boolean;
  /** False for a suspended or otherwise non-operational workspace. */
  workspaceCanMutate: boolean;
  /** Incident lifecycle: a closed condition is not remediated. */
  incidentStatus: string;
  /**
   * False when the condition's subject is gone (deleted, expired, not in this
   * workspace). A record-scoped link is then withheld: a link to a record that
   * no longer exists is a broken route, not guidance. Absent = not known.
   */
  subjectAvailable?: boolean;
};

export type ProjectedRemediation = {
  disposition: RemediationDisposition;
  actions: ReadonlyArray<{
    actionId: RemediationActionId;
    label: string;
    description: string;
    confirm: boolean;
    async: boolean;
    /** The operator must enter a reason before submitting. */
    requiresReason: boolean;
  }>;
  deepLink: RemediationDeepLink | null;
  guidance: string | null;
  unsafeReason: string | null;
};

/**
 * What this caller may see and do about this incident, right now.
 *
 * Every branch that removes an action removes it from the PROJECTION — the
 * browser is never handed a disabled control and asked not to press it.
 */
export function resolveRemediations(
  incident: {
    category: string;
    fingerprint: string;
    sourceId?: string | null;
    /** OPS-031 — a record-scoped link names this record. */
    relatedEvidenceId?: string | null;
  },
  ctx: RemediationContext,
): ProjectedRemediation {
  const registeredEntry = entryForIncident(incident);
  // Account security is a core, self-scoped destination. Do not send a
  // personal/Team operator to an Enterprise page that will return 404.
  const entry = registeredEntry?.deepLink?.href === "/security-center" && ctx.workspaceSecurityAvailable !== true
    ? ACCOUNT_SECURITY_ENTRY
    : registeredEntry;
  const unavailableSecurityAdministration = entry?.deepLink?.href.startsWith("/security-center") === true && ctx.workspaceSecurityAvailable !== true;
  // The destination, made specific to this condition and withheld when the
  // reader cannot open it — a link that resolves to a refusal is not offered.
  const linkFor = (link: RemediationDeepLink | undefined): RemediationDeepLink | null => {
    if (!link) return null;
    if (link.href.startsWith("/security-center") && ctx.workspaceSecurityAvailable !== true) return null;
    if (link.requiredPermission !== null && !ctx.hasPermission(link.requiredPermission)) return null;
    if (link.recordScoped && ctx.subjectAvailable === false) return null;
    const recordId = incident.relatedEvidenceId ?? null;
    return link.recordScoped && recordId && /^[0-9a-f-]{36}$/i.test(recordId)
      ? {
          ...link,
          href: `${link.href}/${recordId}${link.recordTab ? `?tab=${link.recordTab}` : ""}`,
        }
      : link;
  };
  if (!entry) {
    return {
      disposition: "READ_ONLY_GUIDANCE",
      actions: [],
      deepLink: null,
      guidance: null,
      unsafeReason: null,
    };
  }

  if (
    entry.action?.actionId === RESUME_OTS.actionId &&
    ctx.record &&
    otsBlocksPublication(resolveRecordOtsAnchoring(ctx.record))
  ) {
    return {
      disposition: "READ_ONLY_GUIDANCE",
      actions: [],
      deepLink: linkFor(entry.deepLink),
      guidance: OTS_PROOF_INVALID_GUIDANCE,
      unsafeReason: null,
    };
  }

  // A resolved or suppressed condition is not remediated. Acting on one would
  // spend real work to change a record nobody is waiting on.
  const openForAction =
    ctx.incidentStatus === "OPEN" || ctx.incidentStatus === "ACKNOWLEDGED";

  const offered = (a: RemediationAction | undefined) =>
    a &&
    openForAction &&
    ctx.workspaceCanMutate &&
    ctx.can(a.permission) &&
    (!a.operatorPermission || ctx.hasPermission(a.operatorPermission))
      ? [
          {
            actionId: a.actionId,
            label: a.label,
            description: a.description,
            confirm: a.confirm,
            async: a.async,
            requiresReason: a.requiresReason === true,
          },
        ]
      : [];
  // ONE primary action. Where the entry pairs a recovery with the supersession
  // of an exhausted failure, the record's own output decision picks the one
  // that can actually move it.
  const decided = ctx.record?.outputRecovery ?? null;
  const pairedWithSupersede = entry.secondaryAction?.actionId === SUPERSEDE_FAILED_GENERATION.actionId;
  const decides = pairedWithSupersede && decided !== null;
  const actions = [
    ...(decides && decided !== "RECOVER" ? [] : offered(entry.action)),
    ...(decides && decided !== "SUPERSEDE" ? [] : offered(entry.secondaryAction)),
  ];

  // A destination the reader cannot open is withheld, not rendered and
  // refused.
  const deepLink = linkFor(entry.deepLink);

  return {
    disposition: entry.disposition,
    actions,
    deepLink,
    guidance: unavailableSecurityAdministration ? SECURITY_ADMIN_UNAVAILABLE_GUIDANCE : entry.guidance ?? null,
    unsafeReason: entry.unsafeReason ?? null,
  };
}

/** The action descriptor for an id the caller posted. Null if unregistered. */
export function actionById(id: string): RemediationAction | null {
  if (id === RESUME_OTS.actionId) return RESUME_OTS;
  if (id === REGENERATE_ARTIFACTS.actionId) return REGENERATE_ARTIFACTS;
  if (id === SUPERSEDE_FAILED_GENERATION.actionId) return SUPERSEDE_FAILED_GENERATION;
  return null;
}

/**
 * EVERY reader-facing string this registry can project — guidance, unsafe
 * reasons, deep-link labels, action labels and descriptions — for the
 * localization gate: each must have its reviewed de/ar translation in the
 * shared remediation copy.
 */
export function allRemediationTexts(): ReadonlyArray<string> {
  const out = new Set<string>();
  const visit = (e: RemediationEntry | undefined) => {
    if (!e) return;
    if (e.guidance) out.add(e.guidance);
    if (e.unsafeReason) out.add(e.unsafeReason);
    if (e.deepLink) out.add(e.deepLink.label);
    for (const a of [e.action, e.secondaryAction]) {
      if (!a) continue;
      out.add(a.label);
      out.add(a.description);
    }
  };
  for (const e of Object.values(INTEGRITY_ENTRIES)) visit(e);
  for (const e of Object.values(CATEGORY_ENTRIES)) visit(e);
  visit(ACCOUNT_SECURITY_ENTRY);
  out.add(SECURITY_ADMIN_UNAVAILABLE_GUIDANCE);
  for (const e of Object.values(SOURCE_ENTRIES)) visit(e);
  for (const a of [RESUME_OTS, REGENERATE_ARTIFACTS, SUPERSEDE_FAILED_GENERATION]) {
    out.add(a.label);
    out.add(a.description);
  }
  out.add(OTS_PROOF_INVALID_GUIDANCE);
  return [...out];
}

/** Every category the table governs — for the coverage gate. */
export function registeredCategories(): ReadonlyArray<string> {
  return Object.keys(CATEGORY_ENTRIES);
}

// ===========================================================================
// WHO MAY DECLARE A CONDITION RESOLVED — NOT HERE, AND NOT BY CATEGORY
// ===========================================================================

/**
 * THIS FILE NO LONGER ANSWERS THAT QUESTION, AND THAT IS THE CORRECTION.
 *
 * `OPERATOR_RESOLUTION_AUTHORITY` used to live here: a `Record` keyed by
 * `IncidentCategory` deciding whether an operator could declare a condition
 * over. It was total over the enum, which made it look complete, and it was
 * wrong in a way totality could not catch — there are fourteen categories and
 * twenty-two SOURCES, four of which write category WORKER and three of which
 * write REPORT. A rule stated per category was a rule about a set nobody had
 * enumerated.
 *
 * What it cost: `pipeline.report_backlog` inherited
 * `REPORT -> OPERATOR_MAY_RESOLVE` and an operator could close
 * "Report backlog above threshold (26)" while all twenty-six records were
 * still above the threshold.
 *
 * Resolution authority is now declared per SOURCE in
 * `@proovra/shared-runtime`'s `OPERATIONS_SOURCE_LIFECYCLES` and resolved for
 * a condition by `resolveConditionSource`, which reads the FINGERPRINT first.
 * There is no compatibility shim here: a derived export would be a second name
 * for the authority and therefore a second thing to keep in step.
 *
 * What this file still owns is unchanged and deliberately separate:
 * `disposition` says what an operator may DO about a condition. The two come
 * apart in both directions — the report backlog has a real remediation AND is
 * source-truth; a TSA failure has no safe remediation AND is source-truth —
 * and reading one as the other is the conflation the closure removed.
 */
export const RESOLUTION_AUTHORITY_OWNER =
  "@proovra/shared-runtime -> OPERATIONS_SOURCE_LIFECYCLES" as const;
