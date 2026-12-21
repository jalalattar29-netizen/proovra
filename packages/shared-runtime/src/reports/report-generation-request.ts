import { resolveNewReportLanguage, type ReportLanguage } from "./report-language.js";
/**
 * PHASE 12 — POINT 5: the ONE writer of `ReportGenerationRequest` rows.
 *
 * It lives in `shared-runtime` rather than in either service because BOTH
 * produce report generation intent and there must be exactly one authority
 * that decides what a request row means:
 *
 *   * the api, when an authorized route or the evidence-completion fan-out
 *     asks for a report;
 *   * the worker, when the OTS upgrade completes and the report must be
 *     regenerated with the anchored timestamp, and when the lifecycle-recovery
 *     sweep finds evidence that was SIGNED but never reported.
 *
 * Each process passes its own `PrismaClient` — shared-runtime never constructs
 * one — so the two callers share the rule set without sharing a connection.
 *
 * The row is COMMITTED here and the caller enqueues afterwards. A caller that
 * runs this inside an open transaction breaks the durability argument: it
 * would hand out an id whose row a rollback removes.
 */

import type { PrismaClient } from "@prisma/client";
import { Prisma } from "@prisma/client";
// COMMERCIAL SUPERSESSION (2026-09-08) — the SHARED classifier for "this
// terminal reason is one that a change of entitlement makes obsolete". Shared
// so the writer here, the worker's denial path and the customer projection
// cannot each hold their own list.
import {
  isCommerciallyObsoleteTerminalReason,
  // RELIABILITY CLOSURE (2026-09-09) — the SHARED classifier for "this blocked
  // terminal names a condition that can end". Shared for the same reason as the
  // commercial one: the writer here, the worker's claim path and the customer
  // projection must not each hold their own list.
  isRecoverableBlockedTerminalReason,
  classifyTerminalReason,
  // TERMINAL-LOCKOUT CLOSURE (RGA-07) — the shared ceiling on how many times a
  // TECHNICAL terminal at one baseline may be superseded before the record is an
  // operator matter. Shared so the offer and this writer cannot disagree.
  MAX_TERMINAL_SUPERSESSIONS,
  // AUD-027 — the operator's own, separate budget (see the shared constants).
  MAX_OPERATOR_SUPERSESSIONS_PER_WINDOW,
  OPERATOR_SUPERSESSION_WINDOW_MS,
  OPERATOR_SUPERSESSION_INTENT,
  // 2026-10-20 — THE output-producer decision (AUD-01/02/35).
  decideOutputProduction,
  isSystemReissueRequestPurpose,
  outputLifecycleRefusal,
  type OutputProductionEntitlement,
  type OutputProductionRefusal,
} from "@proovra/shared";
import { evaluateEffectiveLegalHold } from "../governance/effective-legal-hold.js";
import { resolveEvidenceWorkspaceId } from "../workspace-scope.js";

/**
 * Artifact kinds a request may name. Bounded because the processor branches on
 * it, and an unbounded string would let a request select a branch that does
 * not exist.
 */
/*
 * P3-5 CLOSURE (2026-09-10) — `EXCHANGE_PACKAGE` was REMOVED from this
 * vocabulary.
 *
 * Nothing ever created a request with it. A repo-wide search finds no
 * `artifactType: "EXCHANGE_PACKAGE"` anywhere, and the processor has no branch
 * for it — so a member whose whole purpose is to select a branch selected one
 * that does not exist.
 *
 * The Exchange Package is a real product surface and is unaffected: it has its
 * own builder (`services/worker/src/exchange-package-builder.ts`), its own
 * bounded kinds (`EXCHANGE_PACKAGE_KINDS`) and its own state machine
 * (`EXCHANGE_PACKAGE_STATES` in @proovra/shared). It has never travelled
 * through `ReportGenerationRequest`, which is why this member had no producer.
 *
 * Removing it is safe at the database too: `report_generation_requests
 * .artifact_type` is a plain VARCHAR with no enum constraint and no row has
 * ever carried this value, so there is nothing to migrate and nothing to read
 * back.
 */
export const REPORT_ARTIFACT_TYPES = [
  "REPORT",
  "VERIFICATION_PACKAGE",
] as const;
export type ReportArtifactType = (typeof REPORT_ARTIFACT_TYPES)[number];

/**
 * Why generation was asked for. Bounded so the operator projection can group
 * requests without surfacing free text a caller controls.
 */
export const REPORT_GENERATION_PURPOSES = [
  "evidence_completed",
  "operator_regenerate",
  /** Retained so historical rows parse; nothing writes it any more. */
  "tsa_repair",
  "lifecycle_recovery",
  /** Retained so historical rows parse; OTS anchoring no longer re-issues. */
  "ots_upgrade_completed",
  "queue_legacy_drain",
  /**
   * EVIDENCE OUTPUT LIFECYCLE (2026-09-29). The first report/package for a
   * record finalized before its subject held a confirmed paid subscription.
   */
  "first_issuance",
  /** The missing package for a report version that exists without one. */
  "package_recovery",
  /** An explicit, authorized updated report documenting later facts. */
  "updated_report",
  /**
   * AUDIT D-03 (2026-11-15) — AUD-011 recovery of a PROVEN-MISSING stored
   * report/package file as one new pair. SERVER-ONLY: minted solely by
   * `requestOutputRecovery` (output-recovery.service.ts) after a live HEAD of
   * the recorded version answered NOT_FOUND; no route accepts a purpose from a
   * caller. The allowance reads it (`first-issuance-allowance.ts`): a
   * recovery of an entitled Free record's first issuance is that first
   * issuance. Stored in a VARCHAR column — no enum, no migration.
   */
  "missing_output_recovery",
  /**
   * B7A-F-006 (free-audit 0ea0) — the linked replacement of an output whose
   * verification-package seal was made by key material later declared
   * COMPROMISED. SERVER-ONLY: minted solely by
   * `requestKeyCompromiseReplacement` (signing-key-compromise-owners.service.ts)
   * after the server itself found the record's latest package sealed by
   * compromised material AND the current signers unaffected; no route accepts
   * a purpose from a caller. The allowance reads it like a missing-file
   * recovery (`first-issuance-allowance.ts`). VARCHAR column — no migration.
   */
  "signing_key_compromise_replacement",
] as const;
export type ReportGenerationPurpose =
  (typeof REPORT_GENERATION_PURPOSES)[number];

export type CreateReportGenerationRequestInput = {
  /** Frozen presentation preference; absent on system callers. */
  reportLocale?: ReportLanguage;
  evidenceId: string;
  purpose: ReportGenerationPurpose;
  artifactType?: ReportArtifactType;
  /**
   * The authorization OUTCOME, decided by the caller's own gate and persisted
   * here. Never accepted from a queue payload, never inferred.
   */
  forceRegenerate?: boolean;
  regenerateReason?: string | null;
  /** Exactly one of these must be set; a request with no principal is refused. */
  requestedByUserId?: string | null;
  requestedByMachineId?: string | null;
  /**
   * For a package-only recovery: the report version whose package is built.
   * Persisted so the worker targets exactly that report.
   */
  reportVersion?: number | null;
  /** What the actor asked for, recorded on the row. */
  intent?: string | null;
  /**
   * The caller's idempotency key for an explicit new version. A second
   * request with the same key for the same record returns the first row.
   */
  clientRequestKey?: string | null;
  /**
   * OPERATOR SUPERSESSION of a TECHNICAL terminal — set only by the
   * Operations remediation path, after it has checked the operator's
   * capability and recorded their reason. Never supersedes an INTEGRITY,
   * POLICY or COMMERCIAL terminal, and never a live request.
   *
   * F-10 (independent forward audit) — also set by the worker's owed
   * chain-verified version (ots-anchored-version.ts) when it re-asks a
   * version whose earlier request failed TECHNICALLY: an owed output, retried
   * at most OTS_OWED_VERSION_MAX_RETRIES times and within this writer's
   * supersession budget.
   */
  supersedeTechnicalTerminal?: boolean;
  /**
   * AUD-027 — an AUTHORIZED OPERATOR supersession (platform incident
   * remediation or the Operations "Retry after exhausted failure"), whose
   * route has already proven the operator's authority and recorded the
   * reason. It draws on the operator budget, not the customer one, and is
   * recorded on the row: the operator as requester, the reason, the intent
   * OPERATOR_SUPERSESSION_INTENT and `requestKey` as the replay key (a repeat
   * of the same operator request returns the same row). Requires
   * `supersedeTechnicalTerminal`; never set by a customer or automatic path.
   */
  operatorSupersession?: { actorUserId: string; reason: string; requestKey: string } | null;
  /**
   * RG-03 (PRO-W1-02 / PRO-W1-08) — the request identity of a SYSTEM RE-ISSUE
   * (isSystemReissueRequestPurpose), appended to the idempotency key so the
   * re-issue is its own request: it never collapses onto another purpose's
   * forced request at the same baseline, and a server-minted attempt ordinal
   * (`kc0`, `kc1`, ...) lets a terminal attempt be followed by a new one
   * within the caller's bound. Ignored for every other purpose.
   */
  systemReissueIdentity?: string | null;
  /**
   * THE OUTPUT-PRODUCER GUARD (2026-10-20, AUD-01/02/35). REQUIRED of every
   * producer: the host's own entitlement reading for this record (the api's
   * eligibility service, the worker's `resolveEvidenceOutputIssuance`). The
   * writer applies `decideOutputProduction` — lifecycle, entitlement and the
   * first-issuance rule — before any row exists, so no producer can create a
   * request for an archived, trashed, destroyed, deleted or not-entitled record.
   * Return null when the reading failed: nothing is created and the caller is
   * told the entitlement is unresolved.
   */
  entitlement: (subject: { id: string; ownerUserId: string; teamId: string | null }) => Promise<OutputProductionEntitlement | null>;
};

/** REPORT-004 — the writer's refusal for a record whose outputs are held by policy. */
export const OUTPUTS_HELD_BY_POLICY_REASON = "outputs_held_by_policy";

export type CreateReportGenerationRequestResult =
  | {
      created: true;
      requestId: string;
      state: string;
      teamId: string;
      /** True when an equivalent request already existed and was reused. */
      deduplicated: boolean;
      /**
       * True when this row SUPERSEDED an earlier terminal one whose blocker has
       * since gone away. Distinct from `deduplicated`, which says the opposite —
       * that no new row was needed. Callers report the two differently: a
       * supersession is the click that finally worked.
       */
      superseded: boolean;
      /** The caller's idempotency key matched an earlier request, returned as-is. */
      replayed?: boolean;
      /**
       * AUD-027 — the supersession was refused because a budget is spent: the
       * customer chain budget (no operator asked) or the operator's windowed
       * budget. The caller collapsed onto the terminal head.
       */
      supersessionBudgetExhausted?: "CUSTOMER" | "OPERATOR";
      /**
       * The terminal reason when `state` is a terminal one, so the caller can
       * tell a still-standing recoverable blocker apart from a dead terminal
       * without re-reading the row it was just handed.
       */
      terminalReasonCode?: string | null;
    }
  | {
      created: false;
      reason: string;
      /**
       * Set when the producer guard refused the record: the bounded business
       * outcome (`NOT_APPLICABLE_*`). An expected answer, never a failure.
       */
      refusal?: OutputProductionRefusal;
      /**
       * Set when the refusal is "a terminal row already stands here". Carries
       * whether that terminal names a condition that COULD end, so the caller
       * can tell a customer "this is blocked" apart from "this is over".
       */
      terminalState?: string;
      terminalReasonCode?: string | null;
      terminalIsRecoverable?: boolean;
    };

/**
 * The key that collapses duplicate intent.
 *
 * It is anchored on the artifact version the request is trying to ADVANCE
 * PAST, which makes it collapsing without being blocking:
 *
 *   * two concurrent completion fan-outs for a record with no report yet both
 *     compute `REPORT:<id>:v0` and produce ONE row;
 *   * two operators clicking regenerate on a record at report v3 both compute
 *     `REPORT:<id>:v3:force` and produce ONE row;
 *   * an operator regenerating AGAIN after that succeeded computes
 *     `REPORT:<id>:v4:force` — genuinely new intent, genuinely a new row.
 *
 * A key without the version would make the second legitimate regenerate a
 * silent no-op. A key with a timestamp would make two concurrent clicks
 * produce two reports. The baseline version is the discriminator that is true.
 */
export function buildReportGenerationIdempotencyKey(input: {
  artifactType: ReportArtifactType;
  evidenceId: string;
  baselineVersion: number;
  forceRegenerate: boolean;
}): string {
  const suffix = input.forceRegenerate ? ":force" : "";
  return `${input.artifactType}:${input.evidenceId}:v${input.baselineVersion}${suffix}`.slice(
    0,
    160,
  );
}

/**
 * Persist one report-generation intent.
 *
 * Never throws. Every failure is a bounded reason so an evidence-completion
 * fan-out cannot be broken by a duplicate-request race.
 */
export async function createReportGenerationRequest(
  prisma: PrismaClient,
  input: CreateReportGenerationRequestInput,
): Promise<CreateReportGenerationRequestResult> {
  const evidenceId = input.evidenceId.trim();
  if (!evidenceId) return { created: false, reason: "evidence_id_required" };

  if (!input.requestedByUserId && !input.requestedByMachineId) {
    // A request with no principal cannot be audited and cannot be authorized
    // after the fact. Refusing here is cheaper than discovering it in the
    // worker, where the only available answer is to fail the job.
    return { created: false, reason: "requester_required" };
  }

  const artifactType: ReportArtifactType = input.artifactType ?? "REPORT";
  const forceRegenerate = input.forceRegenerate === true;
  // AUD-027 — an operator supersession is only ever the named operator's own,
  // with a reason and a replay key; anything less is not one.
  const operator =
    input.operatorSupersession &&
    input.supersedeTechnicalTerminal === true &&
    input.operatorSupersession.actorUserId &&
    input.operatorSupersession.actorUserId === input.requestedByUserId &&
    input.operatorSupersession.reason.trim().length >= 3 &&
    input.operatorSupersession.requestKey.trim().length > 0
      ? input.operatorSupersession
      : null;
  if (input.operatorSupersession && !operator) {
    return { created: false, reason: "operator_supersession_incomplete" };
  }
  const clientRequestKey =
    (operator ? `op:${operator.requestKey.trim()}` : input.clientRequestKey?.trim())?.slice(0, 80) || null;

  // ---- A repeat of an explicit request after a lost response --------------
  // The caller's key names ONE request for this record, whatever state it is
  // in now; the answer is that request, never a second version.
  if (clientRequestKey) {
    const prior = await prisma.reportGenerationRequest.findFirst({
      where: { evidenceId, clientRequestKey },
      select: { id: true, state: true, teamId: true, terminalReasonCode: true },
    });
    if (prior) {
      return {
        created: true,
        requestId: prior.id,
        state: prior.state,
        teamId: prior.teamId,
        deduplicated: true,
        superseded: false,
        replayed: true,
        terminalReasonCode: prior.terminalReasonCode,
      };
    }
  }

  // ---- Tenancy comes from the evidence row, both now and again at run time --
  const evidence = await prisma.evidence.findFirst({
    where: { id: evidenceId },
    select: { id: true, teamId: true, ownerUserId: true, status: true, lifecycleState: true, deletedAt: true, outputsHeldAtUtc: true },
  });
  if (!evidence) return { created: false, reason: "evidence_not_found" };

  // ---- THE OUTPUT-PRODUCER GUARD (AUD-01/02/35) ----------------------------
  // Lifecycle first (no host input needed), then the host's entitlement
  // reading. A refused record gets NO row — an expected business answer.
  const lifecycleRefusal = outputLifecycleRefusal(evidence as never);
  if (lifecycleRefusal) return { created: false, reason: lifecycleRefusal, refusal: lifecycleRefusal };
  // ---- REPORT-004: OUTPUTS HELD BY THE WORKSPACE OUTPUT POLICY -------------
  // The record was sealed while its output policy refused the report/package.
  // No producer creates a request while the hold stands; the api's release
  // path re-reads the policy live and clears the hold before it issues.
  if (evidence.outputsHeldAtUtc) {
    return { created: false, reason: OUTPUTS_HELD_BY_POLICY_REASON };
  }
  let entitlement: OutputProductionEntitlement | null = null;
  try {
    entitlement = await input.entitlement({ id: evidence.id, ownerUserId: evidence.ownerUserId, teamId: evidence.teamId ?? null });
  } catch {
    entitlement = null;
  }
  const hasReport =
    (await prisma.report.findFirst({ where: { evidenceId }, select: { id: true } })) !== null;
  const production = decideOutputProduction({
    subject: evidence as never,
    artifactType,
    entitlement,
    // RG-03 (PRO-O1Z-01, DEC-03) — an owed system re-issue asks lifecycle, not
    // the current commercial entitlement.
    systemReissue: isSystemReissueRequestPurpose(input.purpose),
    historicalFirstIssuance:
      artifactType === "REPORT" &&
      !hasReport &&
      input.purpose !== "evidence_completed" &&
      input.purpose !== "lifecycle_recovery",
  });
  if (!production.produce) {
    return production.refusal
      ? { created: false, reason: production.refusal, refusal: production.refusal }
      : { created: false, reason: "entitlement_unresolved" };
  }
  // THE RECORD'S WORKSPACE (2026-09-29): its team, or — for a Personal
  // record stored with team_id NULL — its owner's personal workspace, the same
  // one every read already scopes it to. Such a record could never be issued
  // or recovered before, because this refused it.
  const workspaceId = await resolveEvidenceWorkspaceId(evidence, prisma);
  if (!workspaceId) {
    // A record with no workspace at all cannot be scoped, and a request that
    // cannot be scoped must not exist.
    return { created: false, reason: "evidence_workspace_unresolved" };
  }

  // ---- The policy version this decision was made under ---------------------
  // "No row at all" is version 0 — the same convention the governance API
  // reports — so a request created before a workspace's first policy edit does
  // not read as stale the moment that edit lands.
  const policy = await prisma.workspaceGovernancePolicy.findFirst({
    where: { teamId: workspaceId },
    select: { version: true },
  });

  const latestReport = await prisma.report.findFirst({
    where: { evidenceId },
    orderBy: { version: "desc" },
    select: { version: true },
  });

  /*
   * THE PACKAGE KEY NAMES THE REPORT VERSION IT PACKAGES (2026-09-29).
   *
   * A package request is for exactly one report version. Its key used to be
   * anchored on the LATEST report, so recovering package v2 while v3 was the
   * latest computed `VERIFICATION_PACKAGE:<id>:v3` — colliding with (and
   * collapsing onto) any request for package v3, possibly returning a row that
   * targets a different version or answering "already terminal" for work
   * that never ran. A report request still advances past the latest version.
   */
  const targetReportVersion =
    artifactType === "VERIFICATION_PACKAGE"
      ? (input.reportVersion ?? latestReport?.version ?? null)
      : null;
  if (artifactType === "VERIFICATION_PACKAGE" && input.reportVersion != null) {
    const target = await prisma.report.findFirst({
      where: { evidenceId, version: input.reportVersion },
      select: { version: true },
    });
    // A package for a report that does not exist cannot be built; refusing
    // here is cheaper than a terminal REPORT_VERSION_NOT_FOUND in the worker.
    if (!target) return { created: false, reason: "report_version_not_found" };
  }

  const systemIdentity =
    isSystemReissueRequestPurpose(input.purpose) && input.systemReissueIdentity
      ? input.systemReissueIdentity.replace(/[^a-z0-9]/gi, "").slice(0, 12)
      : "";
  const baseKey = `${buildReportGenerationIdempotencyKey({
    artifactType,
    evidenceId,
    baselineVersion:
      artifactType === "VERIFICATION_PACKAGE" && targetReportVersion != null
        ? targetReportVersion
        : (latestReport?.version ?? 0),
    forceRegenerate,
  })}${systemIdentity ? `:${systemIdentity}` : ""}`.slice(0, 160);

  /**
   * COMMERCIAL SUPERSESSION (2026-09-08) — THE PERMANENT-LOCKOUT FIX.
   *
   * The key is anchored on the artifact version a request is trying to advance
   * past, which is exactly right while the reason a request fails is technical.
   * It is wrong for the one class of failure that a change of ENTITLEMENT
   * resolves, and that produced a permanent product dead end:
   *
   *   1. a record on a plan without reports gets a request (a recovery sweep,
   *      an OTS follow-up, an operator click);
   *   2. the worker refuses it — `REPORT_NOT_INCLUDED_IN_PLAN`, non-retryable —
   *      and the row goes FAILED_TERMINAL;
   *   3. no report exists, so `baselineVersion` stays 0 forever;
   *   4. the customer upgrades to a plan that DOES include reports;
   *   5. every subsequent request computes the SAME key, collapses onto the
   *      terminal row, and returns `already_terminal`. Operations reported it
   *      to the operator as "Nothing to do — this has already completed."
   *
   * That record could never be given its report by any path in the product.
   *
   * The fix keeps durable idempotency and adds a SUPERSESSION ORDINAL, derived
   * from state already in the database rather than from a clock: two concurrent
   * callers compute the same ordinal and the unique index still elects one
   * winner, while a genuinely new intent after a commercial change gets a
   * genuinely new row. The old row is never rewritten and never deleted — it is
   * the audit record of a refusal that really happened.
   *
   * ONLY commercial terminal reasons supersede. An integrity failure, a policy
   * block or an exhausted technical budget stays terminal, because none of them
   * is resolved by buying something.
   */
  /*
   * ---------------------------------------------------------------------------
   * RELIABILITY CLOSURE (2026-09-09) — THE SAME LOCKOUT, THREE MORE WAYS IN.
   * ---------------------------------------------------------------------------
   * The commercial rule above closed one class and left the identical dead end
   * open for every BLOCKED terminal. `BLOCKED_STALE` and `BLOCKED_POLICY` are
   * terminal states too, they also produce no artifact, so `baselineVersion`
   * also stays 0 — and the three reasons the worker writes there are all
   * conditions that END:
   *
   *   policy_version_changed   a governance policy was edited mid-flight. That
   *                            is a RACE. The next request would have carried
   *                            the new version and simply run.
   *   legal_hold_active        holds are released.
   *   organization_not_active  suspensions are lifted.
   *
   * A workspace admin editing their governance policy at the wrong moment could
   * therefore permanently deny one of their own records a report, with no path
   * out for the customer, the Reports page or the operator console.
   *
   * TWO CONDITIONS, NOT ONE. A reason code records what was true once; it is
   * never permission to act now. So supersession here requires BOTH:
   *
   *   1. the reason is classified recoverable by the shared authority, AND
   *   2. `blockerStillActive()` confirms, against the CURRENT row, that the
   *      blocker has actually gone away.
   *
   * The revalidation predicates are deliberately the SAME reads the worker's
   * claim path performs, so a request this writer mints is one the worker will
   * accept rather than block again a second later.
   */
  /*
   * THE SUPERSESSION HEAD, not the base row.
   *
   * The commercial rule read only the row at `baseKey` and then counted the
   * `:s` rows to pick the next ordinal. That is right the first time and wrong
   * every time after: once `:s1` exists, the base row is still terminal, so a
   * SECOND click computed `:s2` and created a second live request — even while
   * `:s1` was queued and running. Two runnable requests for one record at one
   * baseline is exactly the pair that can race for an artifact version.
   *
   * The decision therefore belongs to the HEAD of the chain — the highest
   * ordinal that exists — because that row is the one describing what is
   * happening now. A non-terminal head means work is already live and the
   * caller collapses onto it.
   */
  const chain = await prisma.reportGenerationRequest.findMany({
    where: {
      evidenceId,
      artifactType,
      OR: [
        { idempotencyKey: baseKey },
        { idempotencyKey: { startsWith: `${baseKey}:s` } },
      ],
    },
    select: { idempotencyKey: true, state: true, terminalReasonCode: true },
  });

  /** `baseKey` is ordinal 0; `baseKey:s<n>` is ordinal n. */
  const ordinalOf = (key: string): number => {
    if (key === baseKey) return 0;
    const suffix = key.slice(baseKey.length + 2); // drop `${baseKey}:s`
    const n = Number.parseInt(suffix, 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  let headOrdinal = 0;
  let head: { state: string; terminalReasonCode: string | null } | null = null;
  for (const row of chain) {
    const ordinal = ordinalOf(row.idempotencyKey);
    if (head === null || ordinal >= headOrdinal) {
      headOrdinal = ordinal;
      head = { state: row.state, terminalReasonCode: row.terminalReasonCode };
    }
  }

  let idempotencyKey =
    headOrdinal === 0 ? baseKey : `${baseKey}:s${headOrdinal}`.slice(0, 160);
  let superseded = false;

  const commerciallyObsolete =
    head?.state === "FAILED_TERMINAL" &&
    isCommerciallyObsoleteTerminalReason(head.terminalReasonCode);

  /*
   * 2026-10-20 (AUD-03/04) — a NOT_APPLICABLE head is an expected business
   * refusal whose condition has ended: the producer guard above just decided
   * this record may receive the output now (it was unarchived, or the plan now
   * includes it). A new row supersedes it; it is not a failure, so it draws on
   * no supersession budget.
   */
  const notApplicableObsolete = head?.state === "NOT_APPLICABLE";

  const blockedButRecoverable =
    (head?.state === "BLOCKED_STALE" || head?.state === "BLOCKED_POLICY") &&
    isRecoverableBlockedTerminalReason(head.terminalReasonCode);

  // The second condition, and the one that makes this safe: the reason says the
  // blocker COULD have ended; this read says whether it actually has.
  const blockerCleared =
    blockedButRecoverable &&
    !(await blockerStillActive(prisma, {
      evidenceId,
      teamId: workspaceId,
      terminalReasonCode: head!.terminalReasonCode,
    }));

  /*
   * OPERATOR SUPERSESSION (2026-09-26). An exhausted TECHNICAL terminal stays
   * terminal for every customer path — another click could only collapse onto
   * it. An operator who holds the capability, and whose reason the caller has
   * recorded, may start a NEW request identity beside it. The old row is kept
   * as the record of what failed. Integrity, policy and commercial terminals
   * are never superseded here: none of them is resolved by trying again.
   */
  const technicalTerminalSuperseded =
    input.supersedeTechnicalTerminal === true &&
    head?.state === "FAILED_TERMINAL" &&
    classifyTerminalReason(head.terminalReasonCode) === "TECHNICAL";

  // TERMINAL-LOCKOUT CLOSURE (RGA-07) — bounded supersession. The chain advances
  // from its HEAD ordinal; once it reaches MAX_TERMINAL_SUPERSESSIONS no further
  // identity is minted and the caller collapses onto the terminal head (a typed
  // refusal the API turns into an operator escalation). A broken record can no
  // longer grow an unbounded supersession chain, and two concurrent callers at
  // the same ordinal still race the unique index for exactly one winner.
  const withinSupersessionBudget = headOrdinal < MAX_TERMINAL_SUPERSESSIONS;

  /*
   * AUD-027 — THE OPERATOR DRAWS ON ITS OWN BUDGET. An authorized operator
   * supersession of a TECHNICAL terminal is bounded by the operator budget:
   * at most MAX_OPERATOR_SUPERSESSIONS_PER_WINDOW operator-minted requests
   * for this RECORD in the window, counted from the rows themselves (their
   * intent marks them). The customer ceiling above no longer collapses it onto
   * the dead head. Its ordinal still advances the chain, so a customer never
   * regains budget from an operator's work.
   */
  let supersessionBudgetExhausted: "CUSTOMER" | "OPERATOR" | undefined;
  let withinBudget = withinSupersessionBudget;
  if (operator && technicalTerminalSuperseded) {
    const since = new Date(Date.now() - OPERATOR_SUPERSESSION_WINDOW_MS);
    const usedByOperators = await prisma.reportGenerationRequest.count({
      where: { evidenceId, intent: OPERATOR_SUPERSESSION_INTENT, createdAtUtc: { gte: since } },
    });
    withinBudget = usedByOperators < MAX_OPERATOR_SUPERSESSIONS_PER_WINDOW;
    if (!withinBudget) supersessionBudgetExhausted = "OPERATOR";
  } else if (
    (commerciallyObsolete || blockerCleared || technicalTerminalSuperseded) &&
    !withinSupersessionBudget
  ) {
    supersessionBudgetExhausted = "CUSTOMER";
  }

  if (
    notApplicableObsolete ||
    ((commerciallyObsolete || blockerCleared || technicalTerminalSuperseded) && withinBudget)
  ) {
    idempotencyKey = `${baseKey}:s${headOrdinal + 1}`.slice(0, 160);
    superseded = true;
  }

  try {
    const created = await prisma.reportGenerationRequest.create({
      data: {
        teamId: workspaceId,
        evidenceId,
        artifactType,
        purpose: input.purpose,
        forceRegenerate,
        renderLocale: await resolveNewReportLanguage(prisma, { artifactType, reportLocale: input.reportLocale, forceRegenerate, evidenceId, ownerUserId: evidence.ownerUserId }),
        regenerateReason:
          (operator ? `operator: ${operator.reason.trim()}` : input.regenerateReason?.trim())?.slice(0, 120) || null,
        requestedByUserId: input.requestedByUserId ?? null,
        requestedByMachineId:
          input.requestedByMachineId?.trim()?.slice(0, 64) || null,
        expectedPolicyVersion: policy?.version ?? 0,
        idempotencyKey,
        state: "QUEUED",
        reportVersion: targetReportVersion,
        // An operator supersession is marked on its row; that mark is what
        // the operator budget counts (AUD-027).
        intent: (operator && superseded ? OPERATOR_SUPERSESSION_INTENT : input.intent?.trim())?.slice(0, 24) || null,
        clientRequestKey,
      },
      select: { id: true, state: true },
    });
    return {
      created: true,
      requestId: created.id,
      state: created.state,
      teamId: workspaceId,
      deduplicated: false,
      superseded,
      terminalReasonCode: null,
    };
  } catch (err) {
    // A unique violation on `idempotency_key` is the race resolving itself:
    // the database decides which concurrent caller wins, and the loser reuses
    // the winner's row rather than creating a second one.
    const isUniqueViolation =
      err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
    if (!isUniqueViolation) {
      return { created: false, reason: "request_persist_failed" };
    }
    const existing =
      (clientRequestKey
        ? await prisma.reportGenerationRequest.findFirst({
            where: { evidenceId, clientRequestKey },
            select: { id: true, state: true, teamId: true, terminalReasonCode: true },
          })
        : null) ??
      (await prisma.reportGenerationRequest.findUnique({
        where: { idempotencyKey },
        select: {
          id: true,
          state: true,
          teamId: true,
          terminalReasonCode: true,
        },
      }));
    if (!existing) return { created: false, reason: "request_persist_failed" };
    return {
      created: true,
      requestId: existing.id,
      state: existing.state,
      teamId: existing.teamId,
      deduplicated: true,
      // The loser of a supersession race did not create the row, but the row it
      // reuses IS the supersession the caller asked for.
      superseded,
      /*
       * RELIABILITY CLOSURE (2026-09-09) — THIS WAS READ AND THEN DROPPED.
       *
       * `terminalReasonCode` was in the SELECT above and absent from the object
       * returned, so every caller that collapsed onto a standing terminal row
       * got `undefined` for it. That is not a cosmetic omission: the API
       * service decides between two customer-facing answers with
       *
       *     isRecoverableBlockedTerminalReason(persisted.terminalReasonCode ?? null)
       *
       * and `null` classifies as NOT recoverable. So a record blocked by an
       * ACTIVE legal hold — a condition that lifts the moment someone releases
       * it — was reported as `TERMINAL`: "the previous generation attempt
       * stopped and cannot be retried in its current state." The truthful
       * answer, `RECOVERABLE_BLOCKED`, says it becomes possible again when the
       * block is lifted.
       *
       * The person most affected is the one who can fix it. Telling them the
       * work is dead is how a recoverable block becomes a support ticket.
       *
       * Only the DEDUPLICATED path was wrong. A freshly created row is QUEUED
       * and genuinely has no terminal reason, which is why the branch above
       * returns null and is correct to.
       */
      terminalReasonCode: existing.terminalReasonCode,
      ...(supersessionBudgetExhausted ? { supersessionBudgetExhausted } : {}),
    };
  }
}

/**
 * IS THE BLOCKER THIS TERMINAL ROW NAMES STILL IN FORCE?
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS A READ AND NOT A RULE
 * ---------------------------------------------------------------------------
 * `isRecoverableBlockedTerminalReason` answers a question about a VOCABULARY —
 * can this kind of blocker end? This answers a question about the WORLD — has
 * this one ended? Supersession needs both, and separating them is what stops a
 * stale reason code from becoming permission to act.
 *
 * Each predicate is deliberately the same read the worker's own claim path
 * performs in `resolveAndClaimReportRequest`. If it were even slightly wider,
 * this writer would mint requests the worker immediately blocks again, and the
 * customer would watch a button do nothing on every press.
 *
 * FAILS CLOSED. Any unknown reason, and any error, answers `true` — the blocker
 * is treated as still active and nothing is superseded. Refusing to supersede
 * leaves the product exactly as it was; superseding wrongly starts work that
 * governance had refused.
 */
/**
 * Exported (F-10 closure, independent forward audit) so the owed OTS-version
 * sweep asks THE same question before it spends a retry on a blocked request.
 */
export async function blockerStillActive(
  prisma: PrismaClient,
  input: {
    evidenceId: string;
    teamId: string;
    terminalReasonCode: string | null;
  },
): Promise<boolean> {
  const code = (input.terminalReasonCode ?? "").trim().toUpperCase();
  try {
    switch (code) {
      /*
       * A STALE POLICY VERSION IS NEVER STILL ACTIVE.
       *
       * The block was "the policy moved under this request", and the new request
       * captures `policy.version` as it is right now — so the condition that
       * blocked the old one cannot, by construction, block the new one for the
       * same reason. If the policy moves again mid-flight the worker will block
       * again, correctly, and that new terminal will itself be recoverable.
       */
      case "POLICY_VERSION_CHANGED":
        return false;

      /*
       * THE SAME PREDICATE THE WORKER USES. Its admission refuses on the
       * effective hold (record, linked case or workspace), so asking only about
       * a record-direct hold here read a standing case or workspace hold as
       * ended: each reconciler pass superseded the blocked request with a new
       * one the worker blocked again (REPORT-007).
       */
      case "LEGAL_HOLD_ACTIVE": {
        const hold = await evaluateEffectiveLegalHold(prisma, {
          teamId: input.teamId,
          evidenceId: input.evidenceId,
        });
        return hold.held;
      }

      /*
       * Lifecycle lives on the Organization, not the workspace — a Team has no
       * status column of its own. Same resolution the claim path performs.
       */
      case "ORGANIZATION_NOT_ACTIVE": {
        const workspace = await prisma.team.findUnique({
          where: { id: input.teamId },
          select: { organizationId: true },
        });
        if (!workspace) return true;
        const organization = await prisma.organization.findUnique({
          where: { id: workspace.organizationId },
          select: { status: true },
        });
        return !organization || organization.status !== "ACTIVE";
      }

      /*
       * RG-03 (PRO-W1-03) — the worker's admission reads Team.closedAtUtc;
       * reopening the workspace clears it.
       */
      case "WORKSPACE_CLOSED": {
        const workspace = await prisma.team.findUnique({
          where: { id: input.teamId },
          select: { closedAtUtc: true },
        });
        return !workspace || workspace.closedAtUtc !== null;
      }

      default:
        // Unclassified. Treat the blocker as still standing.
        return true;
    }
  } catch {
    return true;
  }
}

