/**
 * PROOVRA Phase 2A — Reviewer Workspace shared contracts.
 *
 * Single source of truth for the bounded vocabulary the Reviewer
 * Workspace shares across the API, web, and worker:
 *
 *   * Reviewer role catalog
 *   * Coding field types
 *   * Reviewer verdicts (+ risk / escalation levels)
 *   * QC sample states + verdicts
 *   * Disagreement state machine
 *   * Hotkey codes
 *   * Workspace section ids
 *
 * Hard rules:
 *   1. Append-only enums (renaming a value is a breaking change).
 *   2. Free-form reason strings are bounded ≤ 240 chars at use sites.
 *   3. NEVER asserts authenticity / admissibility of evidence content.
 *      The reviewer workspace records DECISIONS, not truth.
 */

// =============================================================================
// 1. Reviewer roles
// =============================================================================

/**
 * Bounded reviewer role catalog. Each role layered on top of the
 * existing PROOVRA RBAC role (OWNER / ADMIN / MEMBER / VIEWER). The
 * reviewer role describes the *function* a member performs within a
 * review queue; it does not replace the workspace role.
 *
 *   REVIEWER          — performs first-pass review
 *   SENIOR_REVIEWER   — first-pass + adjudication on disagreements
 *   QC_REVIEWER       — performs QC sampling verdicts
 *   SUPERVISOR        — reassigns, balances load, signs off batches
 *   REVIEW_ADMIN      — authors schemas, configures queues + sampling
 */
export const REVIEWER_ROLES = [
  "REVIEWER",
  "SENIOR_REVIEWER",
  "QC_REVIEWER",
  "SUPERVISOR",
  "REVIEW_ADMIN",
] as const;
export type ReviewerRole = (typeof REVIEWER_ROLES)[number];

/**
 * Role → bounded capability set. Drives the in-app permission filter
 * + the server-side gate. The matrix is intentionally small:
 *
 *   review.code              — write coding values on assigned work
 *   review.decide            — record approve/reject/escalate/needs-info
 *   review.annotate          — add annotations
 *   review.escalate          — raise an escalation
 *   review.disagree          — file a disagreement vs. another reviewer's decision
 *   review.adjudicate        — resolve a disagreement
 *   review.qc.verdict        — record QC pass/fail
 *   review.assign            — assign work to a reviewer
 *   review.reassign          — move work between reviewers
 *   review.bulk              — bulk operations (assign/decide)
 *   review.schema.author     — create / edit coding schemas
 *   review.sampling.policy   — configure QC sampling rules
 */
export const REVIEWER_CAPABILITIES = [
  "review.code",
  "review.decide",
  "review.annotate",
  "review.escalate",
  "review.disagree",
  "review.adjudicate",
  "review.qc.verdict",
  "review.assign",
  "review.reassign",
  "review.bulk",
  "review.schema.author",
  "review.sampling.policy",
] as const;
export type ReviewerCapability = (typeof REVIEWER_CAPABILITIES)[number];

export const REVIEWER_ROLE_CAPABILITIES: Readonly<
  Record<ReviewerRole, ReadonlyArray<ReviewerCapability>>
> = {
  REVIEWER: [
    "review.code",
    "review.decide",
    "review.annotate",
    "review.escalate",
    "review.disagree",
  ],
  SENIOR_REVIEWER: [
    "review.code",
    "review.decide",
    "review.annotate",
    "review.escalate",
    "review.disagree",
    "review.adjudicate",
  ],
  QC_REVIEWER: [
    "review.qc.verdict",
    "review.annotate",
  ],
  SUPERVISOR: [
    "review.code",
    "review.decide",
    "review.annotate",
    "review.escalate",
    "review.disagree",
    "review.adjudicate",
    "review.qc.verdict",
    "review.assign",
    "review.reassign",
    "review.bulk",
  ],
  REVIEW_ADMIN: [
    "review.code",
    "review.decide",
    "review.annotate",
    "review.escalate",
    "review.disagree",
    "review.adjudicate",
    "review.qc.verdict",
    "review.assign",
    "review.reassign",
    "review.bulk",
    "review.schema.author",
    "review.sampling.policy",
  ],
};

export function reviewerCapabilitiesForRole(
  role: ReviewerRole,
): ReadonlySet<ReviewerCapability> {
  return new Set(REVIEWER_ROLE_CAPABILITIES[role]);
}

// =============================================================================
// 2. Coding field types
// =============================================================================

export const CODING_FIELD_TYPES = [
  "TEXT",
  "NUMERIC",
  "SINGLE_SELECT",
  "MULTI_SELECT",
  "BOOLEAN",
  "CONFIDENCE_SCORE",
  "REVIEWER_VERDICT",
  "RISK_LEVEL",
  "ESCALATION_LEVEL",
] as const;
export type CodingFieldType = (typeof CODING_FIELD_TYPES)[number];

/** Confidence score domain (0–100). */
export const CONFIDENCE_SCORE_RANGE = { min: 0, max: 100 } as const;

/** Bounded reviewer verdict — final per-evidence decision. */
export const REVIEWER_VERDICTS = [
  "PENDING",
  "APPROVE",
  "REJECT",
  "ESCALATE",
  "NEEDS_INFO",
] as const;
export type ReviewerVerdict = (typeof REVIEWER_VERDICTS)[number];

/** Risk levels. Ordered low → critical. */
export const REVIEWER_RISK_LEVELS = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type ReviewerRiskLevel = (typeof REVIEWER_RISK_LEVELS)[number];

/** Escalation levels. 0 = no escalation. */
export const ESCALATION_LEVELS = [0, 1, 2, 3] as const;
export type EscalationLevel = (typeof ESCALATION_LEVELS)[number];

// =============================================================================
// 3. Disagreement state machine
// =============================================================================

export const DISAGREEMENT_STATES = [
  "FILED",
  "UNDER_SECOND_REVIEW",
  "UNDER_SUPERVISOR_REVIEW",
  "RESOLVED_UPHELD",
  "RESOLVED_OVERTURNED",
  "RESOLVED_PARTIAL",
  "WITHDRAWN",
] as const;
export type DisagreementState = (typeof DISAGREEMENT_STATES)[number];
/** Closure 2026-11-29 (RP-11) — a challenge in one of these states is still open. */
export const DISAGREEMENT_OPEN_STATES: ReadonlyArray<DisagreementState> = ["FILED", "UNDER_SECOND_REVIEW", "UNDER_SUPERVISOR_REVIEW"];

export const DISAGREEMENT_TRANSITIONS: Readonly<
  Record<DisagreementState, ReadonlyArray<DisagreementState>>
> = {
  FILED: ["UNDER_SECOND_REVIEW", "WITHDRAWN"],
  UNDER_SECOND_REVIEW: [
    "UNDER_SUPERVISOR_REVIEW",
    "RESOLVED_UPHELD",
    "RESOLVED_OVERTURNED",
    "RESOLVED_PARTIAL",
    "WITHDRAWN",
  ],
  UNDER_SUPERVISOR_REVIEW: [
    "RESOLVED_UPHELD",
    "RESOLVED_OVERTURNED",
    "RESOLVED_PARTIAL",
  ],
  RESOLVED_UPHELD: [],
  RESOLVED_OVERTURNED: [],
  RESOLVED_PARTIAL: [],
  WITHDRAWN: [],
};

export function isAllowedDisagreementTransition(
  from: DisagreementState,
  to: DisagreementState,
): boolean {
  const allowed = DISAGREEMENT_TRANSITIONS[from] ?? [];
  return (allowed as ReadonlyArray<DisagreementState>).includes(to);
}

// =============================================================================
// 4. QC sample state + verdicts
// =============================================================================

export const QC_SAMPLE_STATES = [
  "SAMPLED",
  "ASSIGNED",
  "IN_PROGRESS",
  "VERDICT_RENDERED",
  "EXPIRED",
] as const;
export type QcSampleState = (typeof QC_SAMPLE_STATES)[number];

export const QC_VERDICTS = ["PASS", "FAIL", "PARTIAL"] as const;
export type QcVerdict = (typeof QC_VERDICTS)[number];

export const QC_FAILURE_REASONS = [
  "INCORRECT_CODING",
  "MISSING_REQUIRED_FIELDS",
  "WRONG_DECISION",
  "MISSED_ESCALATION",
  "INSUFFICIENT_ANNOTATION",
  "POLICY_VIOLATION",
  "OTHER",
] as const;
export type QcFailureReason = (typeof QC_FAILURE_REASONS)[number];

// =============================================================================
// 5. Hotkey catalog
// =============================================================================

export const REVIEWER_HOTKEY_CODES = [
  "NEXT_ITEM",
  "PREVIOUS_ITEM",
  "APPROVE",
  "REJECT",
  "FLAG",
  "ESCALATE",
  "REQUEST_INFO",
  "ASSIGN",
  "SAVE",
  "HELP",
  "TOGGLE_ANNOTATIONS",
  "FOCUS_CODING_PANEL",
  "FOCUS_VIEWER",
] as const;
export type ReviewerHotkeyCode = (typeof REVIEWER_HOTKEY_CODES)[number];

/** Default key bindings (US keyboard, modifier-light). */
export const REVIEWER_DEFAULT_HOTKEYS: Readonly<
  Record<ReviewerHotkeyCode, string>
> = {
  NEXT_ITEM: "j",
  PREVIOUS_ITEM: "k",
  APPROVE: "a",
  REJECT: "r",
  FLAG: "f",
  ESCALATE: "e",
  REQUEST_INFO: "i",
  ASSIGN: "g",
  SAVE: "Mod+s",
  HELP: "?",
  TOGGLE_ANNOTATIONS: "n",
  FOCUS_CODING_PANEL: "c",
  FOCUS_VIEWER: "v",
};

// =============================================================================
// 6. Workspace sections
// =============================================================================

export const REVIEWER_WORKSPACE_SECTIONS = [
  "ASSIGNED_WORK",
  "ACTIVE_REVIEW",
  "REVIEW_QUEUE",
  "ESCALATIONS",
  "QUALITY_CONTROL",
  "DISAGREEMENTS",
  "METRICS",
] as const;
export type ReviewerWorkspaceSection =
  (typeof REVIEWER_WORKSPACE_SECTIONS)[number];

// =============================================================================
// 7. Coding schema categories (semantic vertical templates)
// =============================================================================

export const CODING_SCHEMA_CATEGORIES = [
  "GENERAL_EVIDENCE",
  "INSURANCE_REVIEW",
  "LEGAL_MATTER",
  "INCIDENT_INVESTIGATION",
  "COMPLIANCE_AUDIT",
  "JOURNALISM_REVIEW",
] as const;
export type CodingSchemaCategory = (typeof CODING_SCHEMA_CATEGORIES)[number];

// =============================================================================
// 8. Bounded denial reasons (review-side mutations)
// =============================================================================

export const REVIEWER_DENIAL_REASONS = [
  "WORKSPACE_NOT_FOUND",
  "WORKFLOW_NOT_FOUND",
  "NOT_ASSIGNED",
  "NOT_PERMITTED",
  "WORKFLOW_CLOSED",
  "SCHEMA_NOT_FOUND",
  "SCHEMA_VERSION_MISMATCH",
  "FIELD_NOT_FOUND",
  "FIELD_VALIDATION_FAILED",
  "VERDICT_REQUIRED",
  "RATIONALE_REQUIRED",
  "DISAGREEMENT_NOT_FOUND",
  "DISAGREEMENT_STATE_INVALID",
  "DISAGREEMENT_SELF_FILE",
  // Closure 2026-11-29 (RP-11) — a decision has at most one open challenge.
  "DISAGREEMENT_ALREADY_OPEN",
  "QC_SAMPLE_NOT_FOUND",
  "QC_VERDICT_INVALID",
  /**
   * A-FEAT-7 — the QC reviewer decided the sampled review. QC checks a
   * decision, so its maker cannot check it; the same separation the
   * adjudicator has from both reviews (WORKFLOW-018).
   */
  "QC_REVIEWER_NOT_INDEPENDENT",
  /**
   * PRO-R2-04 — the challenger and the reviewer whose decision is challenged
   * cannot take or resolve the disagreement: second review and adjudication
   * are independent of the earlier deciders.
   */
  "DISAGREEMENT_RESOLVER_NOT_INDEPENDENT",
  "RATE_LIMITED",
  "POLICY_REJECTED",
] as const;
export type ReviewerDenialReason = (typeof REVIEWER_DENIAL_REASONS)[number];

/**
 * What a reviewer reads for each refusal (RT-011). The review pages printed the
 * code itself, so a reviewer saw "Coding refused: NOT_ASSIGNED". A code this
 * table does not know reads as a plain refusal rather than as the code.
 */
const REVIEWER_DENIAL_MESSAGES: Readonly<Record<ReviewerDenialReason, string>> = {
  WORKSPACE_NOT_FOUND: "This workspace is not available to you.",
  WORKFLOW_NOT_FOUND: "This review no longer exists.",
  NOT_ASSIGNED: "This review is assigned to someone else.",
  NOT_PERMITTED: "Your role does not allow this.",
  WORKFLOW_CLOSED: "This review is closed.",
  SCHEMA_NOT_FOUND: "The template for this review no longer exists.",
  SCHEMA_VERSION_MISMATCH: "The template changed. Reload the page and try again.",
  FIELD_NOT_FOUND: "An assessment field no longer exists. Reload the page and try again.",
  FIELD_VALIDATION_FAILED: "An assessment value is not valid for its field.",
  VERDICT_REQUIRED: "Choose a verdict first.",
  RATIONALE_REQUIRED: "Add a rationale first.",
  DISAGREEMENT_NOT_FOUND: "This disagreement no longer exists.",
  DISAGREEMENT_STATE_INVALID: "This disagreement has already moved on. Reload the page.",
  DISAGREEMENT_SELF_FILE: "You cannot file a disagreement against your own decision.",
  DISAGREEMENT_ALREADY_OPEN: "This decision already has an open challenge. Follow it in Challenged decisions; a new one can be filed once it is resolved or withdrawn.",
  QC_SAMPLE_NOT_FOUND: "This quality-check sample no longer exists.",
  QC_VERDICT_INVALID: "That quality-check verdict is not allowed here.",
  QC_REVIEWER_NOT_INDEPENDENT:
    "A reviewer who decided this review cannot quality-check it. Choose someone who did not decide it.",
  DISAGREEMENT_RESOLVER_NOT_INDEPENDENT:
    "The person who filed this disagreement, or whose decision it challenges, cannot review or resolve it. Another reviewer must.",
  RATE_LIMITED: "Too many attempts. Wait a moment and try again.",
  POLICY_REJECTED: "Your workspace's review policy does not allow this.",
};

export function reviewerDenialMessage(reason: string | null | undefined): string {
  return (
    (reason && (REVIEWER_DENIAL_MESSAGES as Record<string, string>)[reason]) ||
    "The request was refused."
  );
}

// =============================================================================
// 9. Workspace aggregate shape (single read for the workspace landing)
// =============================================================================

export const REVIEWER_WORKSPACE_SCHEMA_VERSION =
  "PROOVRA_REVIEWER_WORKSPACE_V1" as const;

export type ReviewerWorkspaceProjection = {
  schemaVersion: typeof REVIEWER_WORKSPACE_SCHEMA_VERSION;
  generatedAtUtc: string;
  /** Bounded reviewer role for the caller. */
  role: ReviewerRole;
  /** Bounded list of capabilities the caller has. */
  capabilities: ReadonlyArray<ReviewerCapability>;
  /** Queue counts by bounded state. */
  queues: Readonly<Record<
    | "assigned"
    | "unassigned"
    | "in_progress"
    | "escalated"
    | "qc"
    | "completed",
    number
  >>;
  /** Disagreement counts for the caller. */
  disagreements: {
    asChallenger: number;
    awaitingAdjudication: number;
    resolvedThisWeek: number;
  };
  /** QC sampling counts visible to the caller. */
  qc: {
    pendingSamples: number;
    rendered7d: number;
    failureRate7dPct: number;
  };
  /**
   * Bounded metric ribbon. T-056 (stage C): rates are per review and null when
   * there is no denominator ("No data"), never 0.
   */
  metrics: {
    /** unit: reviews decided in 7 days */
    throughput7d: number;
    approvalRate7dPct: number | null;
    escalationRate7dPct: number | null;
    avgReviewDurationMs7d: number | null;
  };
  /** Active review pointer (null when none). */
  activeReview: {
    workflowId: string;
    evidenceId: string;
    codingSchemaId: string | null;
    codingSchemaVersion: number | null;
  } | null;
};

/**
 * T-134 — the slugs of the six built-in coding schemas that "Seed default
 * schemas" installs (the API catalog `DEFAULT_SCHEMAS` is pinned to this list
 * by a unit test). Seeding is a no-op for a slug the workspace already holds,
 * archived or not, so the page offers it only while one is missing.
 */
export const CODING_SCHEMA_DEFAULT_SLUGS = [
  "general-evidence",
  "insurance-review",
  "legal-matter",
  "incident-investigation",
  "compliance-audit",
  "journalism-review",
] as const;
