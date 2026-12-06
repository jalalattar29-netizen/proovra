/**
 * Phase 21 — Operational incident service.
 *
 * Public surface:
 *
 *   - `recordIncident(input)` — upsert by (teamId, fingerprint). New
 *     row → INFO/WARNING/HIGH/CRITICAL severity; existing row →
 *     increment `occurrenceCount` + refresh `lastSeenAtUtc`. Returns
 *     `{ created, incident }` so callers can fire an alert ONLY when
 *     the incident is newly created (avoids alert spam on bursts).
 *   - `acknowledgeIncident(input)` / `resolveIncident(input)` /
 *     `suppressIncident(input)` — operator actions. Enforce state
 *     transitions from @proovra/shared.
 *   - `listIncidents(input)` — read for the /ops UI.
 *
 * Privacy:
 *   - safeSummary is bounded to 400 chars via `clipSafeSummary`.
 *   - metadataJson runs through the recursive `redactMetadata`
 *     scrubber before any persistence.
 *   - The service NEVER accepts a raw OTP / phone / signed URL /
 *     session token in either the title or summary. The route layer
 *     is the boundary.
 */

import type { PrismaClient } from "@prisma/client";
import * as prismaPkg from "@prisma/client";
import {
  type IncidentCategory,
  type IncidentSeverity,
  type IncidentStatus,
  type ConditionMessage,
  clipSafeSummary,
  conditionSourceLabel,
  isAllowedIncidentStatusTransition,
  isValidIncidentFingerprint,
  stampConditionMessage,
} from "@proovra/shared";

import {
  buildConditionMetric,
  CONDITION_ACTIVITY_UNKNOWN,
  CONDITION_NOT_DIRECTLY_RESOLVABLE,
  conditionTitle,
  conditionTitleSource,
  CONDITION_STILL_ACTIVE,
  RESOLUTION_NOTE_REQUIRED,
  decideManualResolution,
  decideObservationTransition,
  decisionIsReopen,
  decodeConditionMetric,
  manualResolutionErrorCode,
  markConditionMetricStale,
  offersManualResolution,
  OCCURRENCE_WHILE_SUPPRESSED_EVENT,
  OCCURRENCE_AFTER_RESOLUTION_EVENT,
  lifecycleForSourceId,
  REOPENED_EVENT,
  reopenReasonFor,
  isRegisteredOperationsSource,
  decideConditionSourceForWrite,
  resolveConditionSource,
  RESOLUTION_EVENT_ORIGINS as SHARED_RESOLUTION_EVENT_ORIGINS,
  RESOLVED_BY_DOMAIN_TRUTH_EVENT,
  sourceCarriesMetric,
  type ConditionMetricSnapshot,
  type IncidentTransitionDecision,
  type IncidentTransitionStatus,
  type OperationsSourceId,
  type ResolutionOrigin,
  type SourceActivity,
  type SourceObservation,
} from "@proovra/shared-runtime";

import { prisma as defaultPrisma } from "../../db.js";
import { withinAssignmentWrite } from "../assignment/assignment-write.js";
import {
  platformIncidentWhere,
  scopeForDeclaration,
  scopeForWorkspaceId,
  workspaceIncidentWhere,
  workspaceIncidentWhereWith,
  resolveIncidentSourceWorkspace,
} from "./incident-scope.js";
import { emitTenantAudit } from "../audit/tenant-audit.service.js";
import { evidenceVisibleThroughCasesWhere } from "../cases/case-visibility.js";
import {
  conditionMessageFor,
  conditionSubjectFor,
  conditionTechnicalReferencesFor,
  conditionTextFor,
  messageForAudience,
  PLATFORM_WITHHELD_SUMMARY,
  presentTimelineMessageForAudience,
  resolveConditionSubjectAvailability,
  type ConditionAudience,
} from "../operations/condition-presentation.service.js";
import type { ConditionSubject, ConditionTechnicalReference } from "@proovra/shared";
import { bump, setGauge } from "../ops/metrics.service.js";
import {
  reportConditionSourceDecision,
  reportUnregisteredConditionSource,
} from "../operations/unregistered-condition-diagnostic.js";
import { incidentStatusFilterWhere } from "../operations/incident-open-statuses.js";
import { safeJsonSnapshot } from "./redact.js";

// -----------------------------------------------------------------------------
// Errors
// -----------------------------------------------------------------------------

export type IncidentErrorCode =
  | "incident_not_found"
  | "invalid_fingerprint"
  /**
   * OPS-030 — "Stop notifying" silences a live condition. It may not be done
   * without a stated reason, which is recorded in the condition's history
   * and the audit row.
   */
  | "SUPPRESSION_REASON_REQUIRED"
  | "invalid_status_transition"
  /** A signal was written under a source it does not belong to and could not be normalized (2026-10-14). */
  | "SIGNAL_SOURCE_INCOMPATIBLE"
  /** The assignee is not an ACTIVE, eligible operator of the condition's workspace. */
  | "invalid_assignee"
  /** The source declares SUPPRESSION_NOT_OFFERED. */
  | "SUPPRESSION_NOT_OFFERED"
  /**
   * The condition changed state between the check and the write (an
   * auto-resolution, a reopen or another operator). Nothing was written; the
   * caller re-reads and decides again.
   */
  | "CONDITION_STATE_CHANGED"
  /**
   * An operator tried to declare a condition resolved while its own source
   * still says it is failing. Refused rather than accepted-and-silently-undone:
   * the sweep would have reopened it minutes later, and a status that flips
   * back on its own teaches operators that the button does not mean anything.
   */
  | typeof CONDITION_STILL_ACTIVE
  /**
   * The probe could not read the source at all.
   *
   * A DIFFERENT answer from the one above, and deliberately so. The operator
   * did nothing wrong and the condition is not necessarily still true — the
   * platform could not check, and saying "still active" would be asserting
   * something the server does not know. Nothing is written either way.
   */
  | typeof CONDITION_ACTIVITY_UNKNOWN
  /**
   * The condition's source declares that nobody may directly resolve it: the
   * workspace cannot truthfully say it recovered and no safe probe exists.
   * The projection offers no Resolve control for these; this answers a request
   * that arrived from a stale client or a direct API call anyway.
   */
  | typeof CONDITION_NOT_DIRECTLY_RESOLVABLE
  /**
   * An OPERATOR_DECISION condition was closed with no written conclusion.
   * The one refusal an operator can act on immediately.
   */
  | typeof RESOLUTION_NOTE_REQUIRED;

export class IncidentError extends Error {
  readonly code: IncidentErrorCode;
  /**
   * 2026-12-01 — optional, operator-safe facts about the refusal (e.g. which
   * review escalation keeps a `review.escalation` condition active). Never a
   * tenant's words; ids and reason codes only.
   */
  readonly details?: Record<string, string>;
  constructor(code: IncidentErrorCode, details?: Record<string, string>) {
    super(code);
    this.code = code;
    if (details) this.details = details;
  }
}

// -----------------------------------------------------------------------------
// DURABLE RESOLUTION PROVENANCE
// -----------------------------------------------------------------------------

/**
 * The event types that record a resolution, and what each one means.
 *
 * THE TABLE MOVED. It lived here AND in the Worker's emitter, as two frozen
 * object literals describing the same rows of the same table — the second one
 * annotated "duplicated as data rather than imported". The decision that reads
 * it was already shared, so the data had no reason not to be: it now lives in
 * `@proovra/shared-runtime` beside `decideObservationTransition`, and both
 * hosts import THAT.
 *
 * Re-exported under the long-standing local names so existing readers and the
 * suites that pin them keep working, with no second definition anywhere.
 *
 * Provenance is read from the EVENT HISTORY and from nothing else. Neither
 * `resolvedAtUtc`, nor `resolvedByUserId`, nor the note, nor elapsed time can
 * distinguish "the source recovered" from "a person said it was fine": the
 * first two are written by both paths and the last is written by neither.
 */
export const RESOLUTION_EVENT_ORIGINS: Readonly<Record<string, ResolutionOrigin>> =
  SHARED_RESOLUTION_EVENT_ORIGINS;

export { REOPENED_EVENT, OCCURRENCE_WHILE_SUPPRESSED_EVENT };

/**
 * Where the MOST RECENT resolution of this condition came from.
 *
 * Returns `LEGACY_UNKNOWN` when the history holds no resolution event — which
 * is the honest answer for every row resolved before this vocabulary existed,
 * and for any row whose event write was lost. It is never upgraded to
 * SOURCE_RECOVERY by guesswork: that would launder a premature operator close
 * into a recurrence and erase the distinction this function exists to make.
 */
export async function readResolutionOrigin(
  incidentId: string,
  client: PrismaClient,
): Promise<ResolutionOrigin> {
  try {
    const latest = await client.operationalIncidentEvent.findFirst({
      where: {
        incidentId,
        eventType: { in: Object.keys(RESOLUTION_EVENT_ORIGINS) },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { eventType: true },
    });
    if (!latest) return "LEGACY_UNKNOWN";
    return RESOLUTION_EVENT_ORIGINS[latest.eventType] ?? "LEGACY_UNKNOWN";
  } catch {
    // The history is unreadable. That is ambiguity, not a recurrence.
    return "LEGACY_UNKNOWN";
  }
}

// -----------------------------------------------------------------------------
// recordIncident — upsert by (teamId, fingerprint)
// -----------------------------------------------------------------------------

/**
 * WHAT THE CONDITION SAYS — a semantic code, or (tests and legacy callers
 * only) literal English.
 *
 * Production writers pass `message`: a code from the shared catalogue
 * (packages/shared/src/operations-condition-messages.ts) and its structured
 * params. The stored English `title` / `safeSummary` are rendered from that
 * same catalogue here, and the code and params are stored beside them, so
 * every client renders the condition in its own language and the English can
 * never drift from the translations. `operations-condition-message-writers`
 * proves every production call site passes a code.
 */
export type RecordIncidentText =
  | { message: ConditionMessage; title?: never; safeSummary?: never }
  | { message?: never; title: string; safeSummary: string };

export type RecordIncidentInput = RecordIncidentText & {
  teamId?: string | null;
  /**
   * WHICH REGISTERED OPERATIONS SOURCE THIS CONDITION COMES FROM.
   *
   * REQUIRED, and required is the whole correction. Lifecycle authority used
   * to be derived from `category` and then from `fingerprint`; the second
   * covered the eleven shapes the discovery sweep writes and left fifteen
   * other production emitters — in both hosts — resolving to an
   * "unregistered" contract that let an operator close a condition the system
   * could not even identify.
   *
   * The id must name a row in `OPERATIONS_SOURCE_LIFECYCLES`. An unregistered
   * id is not rejected at the write — losing an observed condition is worse
   * than recording an unclassified one — but it fails closed at every read:
   * NO_DIRECT_RESOLUTION, activity UNKNOWN, no Resolve control, and a bounded
   * internal diagnostic so the gap is visible rather than silent.
   */
  sourceId: OperationsSourceId;
  category: IncidentCategory;
  severity: IncidentSeverity;
  fingerprint: string;
  requestId?: string | null;
  traceId?: string | null;
  relatedEvidenceId?: string | null;
  relatedJobId?: string | null;
  relatedProvider?: string | null;
  runbookSlug?: string | null;
  metadata?: Record<string, unknown> | null;
  /**
   * A DELIBERATE PLATFORM-WIDE CONDITION (OPS-022 / OPS-027 / OPS-009).
   *
   * Stored with scope PLATFORM and no team. It is visible only through the
   * platform authorities and never through a tenant surface. A NULL team
   * WITHOUT this flag still becomes LEGACY_UNSCOPED — the flag is the explicit
   * declaration the scope model has always required, never an inference.
   */
  platform?: boolean;
  /**
   * THE CURRENT AGGREGATE VALUE, for a source whose contract declares one.
   *
   * Supplied by the observation that found the condition, and REWRITTEN on the
   * row every time. The number used to live in `title` — "Report backlog above
   * threshold (26)" — which this writer never refreshed, so a workspace that
   * worked its backlog down to 22 kept reading 26 indefinitely.
   *
   * `undefined` means this source has no metric and the column is left alone.
   * `null` means the observation FAILED, and the previous snapshot is kept and
   * flagged stale rather than being replaced with a zero that would read as
   * recovery.
   */
  metric?: ConditionMetricSnapshot | null;
};

export type RecordIncidentResult = {
  created: boolean;
  incident: prismaPkg.OperationalIncident;
};

/** The compare-and-set update matched no row in the status it was decided against. */
function isRecordNotFound(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2025"
  );
}

/**
 * Is this the unique index refusing a duplicate identity?
 *
 * Narrow on PURPOSE. Any other Prisma error — a dead connection, a missing
 * column, a foreign key — must propagate: a writer that treats every failure
 * as "somebody else got there first" silently drops observations, which is a
 * worse defect than the duplicate it was meant to prevent.
 */
function isIncidentIdentityCollision(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  );
}

/**
 * The stored text and code for a write. A message whose params do not satisfy
 * its code's declared shape is a writer bug: it is counted, and the row is
 * written WITHOUT a code under its source's own label, so the observation is
 * kept and no reader renders a half-filled sentence.
 */
export function resolveRecordIncidentText(input: RecordIncidentText & { sourceId: string }): {
  title: string;
  summary: string;
  messageCode: string | null;
  messageParams: Record<string, string | number> | null;
} {
  if (input.message) {
    const stamped = stampConditionMessage(input.message);
    if (stamped) {
      return { title: stamped.title, summary: stamped.summary, messageCode: stamped.code, messageParams: stamped.params };
    }
    bump("operations_condition_message_invalid_total");
    const label =
      lifecycleForSourceId(input.sourceId)?.displayLabel ??
      "Operational condition";
    return {
      title: label,
      summary: "This condition was recorded without readable details.",
      messageCode: null,
      messageParams: null,
    };
  }
  return { title: input.title ?? "", summary: input.safeSummary ?? "", messageCode: null, messageParams: null };
}

/**
 * THE WRITE BOUNDARY (2026-10-14). The old security-event bridge filed every
 * `upload_stalled` sweep signal of a workspace under `intake.delivery_failed`
 * — a different condition. Nothing may file a signal under another source:
 *
 *   - a security-event fingerprint is written only under the source its event
 *     type is CLASSIFIED to (a mismatch is normalized); an event owned by a
 *     DEDICATED writer, a ROUTINE one, or an unclassified one is refused —
 *     its own writer, or nothing, records it;
 *   - the message's catalogue entry names its permitted source(s); a mismatch
 *     is normalized to the one permitted source or refused
 *     (`decideConditionSourceForWrite`, shared with the worker writer);
 *   - an exact legacy identity of a RETIRED or HISTORICAL source is never written again.
 *
 * Every normalization and refusal records a bounded diagnostic.
 */
async function canonicalSourceForWrite(input: RecordIncidentInput): Promise<RecordIncidentInput> {
  const refuse = (reason: string): never => {
    reportConditionSourceDecision({
      outcome: "REFUSED",
      declaredSourceId: input.sourceId,
      decidedSourceId: null,
      reason,
      teamId: input.teamId ?? null,
      writer: "api.recordIncident",
    });
    throw new IncidentError("SIGNAL_SOURCE_INCOMPATIBLE");
  };
  let sourceId = input.sourceId;
  const securityEvent = /:security_event:([a-z0-9_]+)$/.exec(input.fingerprint)?.[1];
  if (securityEvent) {
    const { classifySecurityEvent } = await import("../security/security-event.service.js");
    const disposition = classifySecurityEvent(securityEvent);
    if (disposition.kind !== "CLASSIFIED") refuse(`SECURITY_EVENT_${disposition.kind}`);
    else sourceId = disposition.classification.sourceId;
  }
  const stamped = input.message ? stampConditionMessage(input.message) : null;
  const decision = decideConditionSourceForWrite({
    sourceId,
    fingerprint: input.fingerprint,
    messageCode: stamped?.code ?? null,
  });
  if (!decision.ok) refuse(decision.reason);
  const decided = decision.ok ? decision.sourceId : sourceId;
  if (decided !== input.sourceId) {
    reportConditionSourceDecision({
      outcome: "NORMALIZED",
      declaredSourceId: input.sourceId,
      decidedSourceId: decided,
      reason: securityEvent ? "SECURITY_EVENT_CLASSIFICATION" : "MESSAGE_SOURCE",
      teamId: input.teamId ?? null,
      writer: "api.recordIncident",
    });
  }
  return decided === input.sourceId ? input : { ...input, sourceId: decided };
}

/**
 * The dedupe read `recordIncident` makes first (what the code reads, nothing
 * else — see the note at its use). Exported so a sweep that already reads a
 * workspace's conditions for the whole pass can hand the row in.
 */
export const INCIDENT_DEDUPE_SELECT = {
  id: true,
  status: true,
  severity: true,
  requestId: true,
  traceId: true,
  relatedEvidenceId: true,
  relatedJobId: true,
  relatedProvider: true,
  sourceId: true,
  // The PREVIOUS snapshot, so a refreshed metric can carry a real
  // `previousValue` and `delta` rather than having them recomputed by
  // whoever renders it — and so a failed observation can keep the last
  // values it successfully read instead of zeroing them.
  metricSnapshot: true,
} as const;

export type IncidentDedupeRow = prismaPkg.Prisma.OperationalIncidentGetPayload<{
  select: typeof INCIDENT_DEDUPE_SELECT;
}>;

export type RecordIncidentOptions = {
  /**
   * CAP-6 — the WORKSPACE row this observation's (teamId, fingerprint) named
   * when the caller read the whole pass at once (`null`: it did not exist).
   * Used in place of the first dedupe read only. Staleness is safe by the
   * same mechanisms a racing writer already relies on: a row created since
   * makes the create collide and re-read; a row changed since fails the
   * compare-and-set and re-reads. Ignored for a NULL-team (platform) write.
   */
  knownExisting?: IncidentDedupeRow | null;
};

export async function recordIncident(
  declaredInput: RecordIncidentInput,
  client: PrismaClient = defaultPrisma,
  options: RecordIncidentOptions = {},
): Promise<RecordIncidentResult> {
  if (!isValidIncidentFingerprint(declaredInput.fingerprint)) {
    throw new IncidentError("invalid_fingerprint");
  }
  if (declaredInput.platform && declaredInput.teamId) {
    // A platform declaration with a workspace is the contradiction the scope
    // column exists to prevent.
    throw new IncidentError("invalid_fingerprint");
  }
  // A SIGNAL IS FILED ONLY UNDER ITS OWN SOURCE (2026-10-14) — decided here,
  // at the write boundary, before anything is read or written.
  const input = await canonicalSourceForWrite(declaredInput);
  const text = resolveRecordIncidentText(input);
  const safeTitle = clipSafeSummary(text.title).slice(0, 180);
  const safeSummary = clipSafeSummary(text.summary);
  const sanitisedMetadata =
    input.metadata != null ? safeJsonSnapshot(input.metadata) : null;

  // Atomic upsert. Prisma's upsert keys on the unique (teamId,
  // fingerprint) — when the row already exists we update lastSeenAtUtc
  // + occurrenceCount + status (if it was RESOLVED/SUPPRESSED we
  // reopen it, mirroring the documented Phase 21 invariant that a
  // fresh occurrence after resolution opens a new occurrence).
  // WORKSPACE-SCOPE CONVERGENCE — the NULL-team branch is a separate lookup,
  // and it has to be.
  //
  // The compound unique `(teamId, fingerprint)` CANNOT be queried with a null
  // teamId: Prisma rejects `Argument \`teamId\` must not be null` at runtime.
  // The `as never` cast that used to sit here hid exactly that from the
  // compiler, so `security-event.service.ts` — whose `input.teamId ?? null`
  // records account-tier events — threw on every such write instead of
  // recording one. The cast made a runtime crash look like a type
  // accommodation.
  //
  // It could not have deduplicated them either. PostgreSQL treats NULLs as
  // DISTINCT in a unique index, so `(NULL, 'fingerprint')` never collides with
  // itself and the constraint provides no exclusion at all for these rows. The
  // dedup for them is therefore explicitly at the application layer, which is
  // where it was always actually happening.
  // ---------------------------------------------------------------------
  // THE LOOKUP IS EXPLICITLY NARROW, AND THAT IS NOT A MICRO-OPTIMISATION.
  //
  // Both branches used to carry no `select`, which makes Prisma request EVERY
  // scalar column the model declares. That turned this statement into a
  // full-width compatibility check between the image's data model and the
  // database, executed before any condition-specific logic ran — so ONE
  // column the model declared and the database lacked failed the FIRST
  // statement of every recordIncident call, identically for every category.
  //
  // The observed production signature was exactly that: six sources that
  // write all failed, five sources that only read all succeeded, and the
  // workspace showed zero conditions over a real backlog.
  //
  // What is selected here is precisely what the code below reads, and nothing
  // else. It is deliberately NOT a fix for a schema disagreement — the create
  // and update below still return full rows and would still fail against a
  // database missing a declared column, which is correct: masking a
  // deployment mismatch inside the writer would hide it until something
  // worse found it. `operations-writer-schema-contract.ts` is what refuses to
  // report Healthy in that state.
  // ---------------------------------------------------------------------
  const DEDUPE_SELECT = INCIDENT_DEDUPE_SELECT;

  // AN UNREGISTERED SOURCE IS RECORDED, NOT REFUSED.
  //
  // Losing an OBSERVED condition is strictly worse than carrying an
  // unclassified one: the first is a real fault nobody can see, the second is
  // a real fault that fails closed and names itself in a diagnostic. The
  // emitter-totality gate is what stops an unregistered id ever shipping; this
  // is what happens if one does anyway.
  if (!isRegisteredOperationsSource(input.sourceId)) {
    reportUnregisteredConditionSource({
      sourceId: input.sourceId,
      category: input.category,
      teamId: input.teamId ?? null,
      writer: "api.recordIncident",
    });
  }

  /**
   * ADM-013 PHASE 4 — the dedupe read, NAMED so it can be run twice.
   *
   * The NULL-team arm is a `findFirst` and not a `findUnique`, and that is a
   * consequence rather than a style choice: `@@unique([teamId, fingerprint])`
   * does not deduplicate these rows at all. A standard Postgres unique index
   * treats NULL as distinct from NULL, so `(NULL, 'x')` and `(NULL, 'x')` both
   * insert. Measured, not assumed: against a fully-migrated PostgreSQL 16
   * database, two identical NULL-team rows insert with no error.
   *
   * `orderBy: firstSeenAtUtc asc` therefore picks the OLDEST of however many
   * exist — the one carrying the real history — rather than an arbitrary one.
   */
  const readExisting = () =>
    input.teamId
      ? client.operationalIncident.findUnique({
          where: {
            teamId_fingerprint: {
              teamId: input.teamId,
              fingerprint: input.fingerprint,
            },
          },
          select: DEDUPE_SELECT,
        })
      : client.operationalIncident.findFirst({
          where: { teamId: null, fingerprint: input.fingerprint },
          orderBy: { firstSeenAtUtc: "asc" },
          select: DEDUPE_SELECT,
        });

  let existing =
    input.teamId && options.knownExisting !== undefined ? options.knownExisting : await readExisting();

  // Definite assignment: exactly one of the two branches below assigns `row`,
  // and the compiler cannot see that through the race recovery.
  let row!: prismaPkg.OperationalIncident;
  let created = false;
  let existingStatusBeforeWrite: prismaPkg.IncidentStatus | null = null;
  /** What the shared authority decided. A create is not a decision it makes. */
  let decision: IncidentTransitionDecision = "OBSERVATION_ONLY";
  if (!existing) {
    // -----------------------------------------------------------------------
    // READ-THEN-CREATE IS A RACE. THIS IS WHERE IT LOSES SAFELY.
    //
    // Two evaluators observing the same condition in the same moment both miss
    // on the read above and both reach this create.
    //
    //   * For a WORKSPACE row the unique index rejects the loser, and that
    //     surfaced as an unhandled P2002 out of a scanner — a real condition
    //     dropped because a colleague observed it first.
    //   * For a PLATFORM or legacy NULL-team row nothing rejected anything and
    //     BOTH rows were written. That is one of the ways the incident table
    //     accumulated siblings that read as separate faults.
    //
    // Losing the race is not an error: the winner's row is the row this
    // observation wanted. The loser re-reads and continues down the UPDATE
    // path — the same path a second observation a moment later would take — so
    // the occurrence is counted once, on one row, either way.
    //
    // This is the WRITER half, and it is the half that is SAFE TO SHIP ALONE.
    // The database half is a partial unique index on (fingerprint) WHERE
    // team_id IS NULL, created at the end of
    // `sql/convergence/2026-09-01-operational-incident-platform-identity.sql`
    // — an OPERATOR script rather than a migration, because creating that index
    // requires first MERGING the duplicates that already exist, and a merge
    // DELETEs production rows. That decision belongs to somebody who has read
    // the production diagnostic, not to an unattended `migrate deploy`. The
    // repository's own migration safety gate agrees: DELETE_FROM in a
    // post-baseline migration is CRITICAL with no guarded form.
    //
    // Neither half is sufficient alone. Without the index a platform duplicate
    // is silent; without this catch the index turns a duplicate into a LOST
    // OBSERVATION, which is worse than the duplicate it prevents. Shipping this
    // half first is therefore the correct order: it is a no-op until the index
    // exists, and it is already load-bearing for WORKSPACE rows, whose unique
    // constraint has been rejecting racing writers all along.
    // -----------------------------------------------------------------------
    const createData = {
      data: {
        teamId: input.teamId ?? null,
        // THE DECLARED SOURCE. Persisted so no reader has to infer it.
        sourceId: input.sourceId,
        // WORKSPACE-SCOPE CONVERGENCE — the scope is DERIVED here, never
        // defaulted. Relying on the column default would write WORKSPACE onto
        // a NULL-team row, which is precisely the contradiction the
        // discriminator exists to make impossible.
        scope: input.platform
          ? scopeForDeclaration({ kind: "PLATFORM" })
          : scopeForWorkspaceId(input.teamId),
        category: input.category as prismaPkg.IncidentCategory,
        severity: input.severity as prismaPkg.IncidentSeverity,
        status: prismaPkg.IncidentStatus.OPEN,
        fingerprint: input.fingerprint,
        title: safeTitle,
        safeSummary,
        messageCode: text.messageCode,
        messageParams: text.messageParams ?? prismaPkg.Prisma.DbNull,
        requestId: input.requestId?.slice(0, 128) ?? null,
        traceId: input.traceId?.slice(0, 128) ?? null,
        relatedEvidenceId: input.relatedEvidenceId ?? null,
        relatedJobId: input.relatedJobId?.slice(0, 128) ?? null,
        relatedProvider: input.relatedProvider?.slice(0, 64) ?? null,
        runbookSlug: input.runbookSlug?.slice(0, 64) ?? null,
        openedBySystem: true,
        // `undefined` leaves the column at its NULL default, which is correct
        // for every source whose contract declares no metric.
        metricSnapshot:
          input.metric === undefined
            ? undefined
            : ((input.metric ?? undefined) as
                | prismaPkg.Prisma.InputJsonValue
                | undefined),
      },
    } satisfies prismaPkg.Prisma.OperationalIncidentCreateArgs;

    try {
      row = await client.operationalIncident.create(createData);
      created = true;
      bump("operational_incident_opened");
    } catch (err) {
      if (!isIncidentIdentityCollision(err)) throw err;
      bump("operational_incident_create_raced");
      existing = await readExisting();
      if (!existing) {
        // The index rejected the insert and the row it collided with is not
        // visible to this read. That is a real inconsistency — a constraint
        // this writer does not model — and swallowing it would drop the
        // observation while reporting success.
        throw err;
      }
    }
  }

  // COMPARE-AND-SET. The decision below is made against `existing.status`,
  // and the write is conditioned on that status still being current: an
  // operator acknowledgement or a recovery sweep landing between the read and
  // the write makes the write a no-op, and the observation is re-decided
  // against the new state. Without it an observation decided on OPEN could
  // overwrite a resolution or acknowledgement written a moment earlier.
  let casAttempts = 0;
  let stateReobservation = false;
  while (existing) {
    // ---------------------------------------------------------------------
    // ONE AUTHORITY DECIDES WHAT AN OBSERVATION MAY DO.
    //
    // This branch used to reopen RESOLVED and SUPPRESSED rows unconditionally
    // and record the result as an `increment`. That destroyed the resolver
    // identity and the operator note, and left no event saying a reopen had
    // happened — so a genuine recurrence and a silently-erased decision were
    // indistinguishable afterwards.
    //
    // The rule now lives in `@proovra/shared-runtime`, which the Worker writer
    // consumes too. This service still owns every read and write; what it no
    // longer owns is a second copy of the rule.
    // ---------------------------------------------------------------------
    // Provenance is read ONLY when it can matter — a RESOLVED row facing an
    // active observation — so an ordinary re-fire costs no extra query.
    const previousResolutionOrigin =
      existing.status === prismaPkg.IncidentStatus.RESOLVED
        ? await readResolutionOrigin(existing.id, client)
        : null;
    decision = decideObservationTransition({
      currentStatus: existing.status as IncidentTransitionStatus,
      // Every call to `recordIncident` IS an active observation: it is called
      // because a source saw the condition. Recovery is observed elsewhere,
      // by `resolveRecoveredConditions`, from the domain own truth.
      observation: "SOURCE_ACTIVE" satisfies SourceObservation,
      previousResolutionOrigin,
      // The source's DECLARED recurrence policy, enforced: a NEW_CONDITION
      // source's resolved bucket is never reopened by a late observation.
      recurrencePolicy: lifecycleForSourceId(existing.sourceId ?? input.sourceId)?.recurrencePolicy ?? null,
    });
    const reopening = decisionIsReopen(decision);
    // A STATE source re-checking a condition has observed nothing NEW unless
    // the recurrence decision reopens it: the row's freshness, text and metric
    // are refreshed, but the occurrence is not counted again and no history
    // event is written. A genuinely new occurrence of a state (it recovered,
    // then came back) is exactly what the decision above reopens, once; a
    // resolution the decision does not undo is not re-counted by every check.
    stateReobservation =
      !reopening &&
      lifecycleForSourceId(existing.sourceId ?? input.sourceId)?.observationModel === "STATE";

    // ---------------------------------------------------------------------
    // THE CURRENT VALUE IS REWRITTEN. THE IDENTITY IS NOT.
    //
    // `title` and `safeSummary` used to be written once, on create, and never
    // touched again. That was invisible while titles described a condition,
    // and became a defect the moment they contained a NUMBER: 26 was true when
    // the condition opened and then simply sat there.
    //
    // Titles are now stable and count-free, so refreshing them is cheap and
    // has no downside — a corrected description reaches existing rows instead
    // of applying only to workspaces unlucky enough to hit the condition
    // later. The number lives in `metricSnapshot` and is refreshed here.
    //
    // `fingerprint` is NOT among these. It is the identity, it is count-free,
    // and rewriting it would turn one condition with a history into two.
    // ---------------------------------------------------------------------
    const previousMetric = decodeConditionMetric(existing.metricSnapshot);
    const nextMetric =
      input.metric === undefined
        ? undefined
        : input.metric === null
          ? // The observation FAILED. Keep the last values that were actually
            // observed and flag them; never replace them with zero, which
            // would read as recovery, and never drop them, which would read as
            // "this condition has no metric".
            markConditionMetricStale(previousMetric)
          : buildConditionMetric({
              currentValue: input.metric.currentValue,
              thresholdValue: input.metric.thresholdValue,
              criticalThresholdValue: input.metric.criticalThresholdValue,
              unit: input.metric.unit,
              observedAtUtc: new Date(input.metric.observedAtUtc),
              truncated: input.metric.truncated,
              affectedEntityType: input.metric.affectedEntityType,
              previous: previousMetric,
            });

    const data: Record<string, unknown> = {
      lastSeenAtUtc: new Date(),
      ...(stateReobservation ? {} : { occurrenceCount: { increment: 1 } }),
      title: safeTitle,
      safeSummary,
      // Re-stamped with the text: the code always describes the stored words.
      messageCode: text.messageCode,
      messageParams: text.messageParams ?? prismaPkg.Prisma.DbNull,
      runbookSlug: input.runbookSlug?.slice(0, 64) ?? undefined,
      // A row written before `source_id` existed gets stamped by the first
      // writer to re-observe it. Never OVERWRITTEN: a row that already carries
      // an id keeps it, so a re-observation cannot silently move a condition
      // from one lifecycle contract to another.
      ...(existing.sourceId ? {} : { sourceId: input.sourceId }),
      ...(nextMetric === undefined
        ? {}
        : {
            metricSnapshot: (nextMetric ??
              prismaPkg.Prisma.DbNull) as prismaPkg.Prisma.InputJsonValue,
          }),
      // Update the "latest" correlation hints so operators always see
      // the freshest context. Older context is preserved in the
      // OperationalIncidentEvent history.
      requestId: input.requestId?.slice(0, 128) ?? existing.requestId,
      traceId: input.traceId?.slice(0, 128) ?? existing.traceId,
      relatedEvidenceId: input.relatedEvidenceId ?? existing.relatedEvidenceId,
      relatedJobId: input.relatedJobId?.slice(0, 128) ?? existing.relatedJobId,
      relatedProvider: input.relatedProvider?.slice(0, 64) ?? existing.relatedProvider,
      // -------------------------------------------------------------------
      // SEVERITY: RECALCULATED FOR A METRIC, ESCALATE-ONLY FOR AN EVENT.
      //
      // An event-shaped condition keeps the escalate-only rule it has always
      // had: a burst that reached HIGH does not become WARNING again because
      // the next occurrence happened to be quieter, and the worst thing that
      // happened is part of what happened.
      //
      // A condition whose severity is a FUNCTION of a live value is different.
      // Its posture is computed from `currentValue` against the source's own
      // thresholds, so a backlog that falls from 140 to 40 is genuinely HIGH
      // now, not CRITICAL-because-it-once-was. Leaving it latched would be the
      // frozen-count defect a second time, in a second column — and the value
      // beside it would say 40 while the badge said CRITICAL.
      // -------------------------------------------------------------------
      //
      // A REOPEN is a new active interval and is evaluated on its OWN facts:
      // the severity of the occurrence observed now, never the worst one from
      // a cycle that already ended.
      severity:
        input.metric != null || reopening
          ? (input.severity as prismaPkg.IncidentSeverity)
          : severityRank(input.severity) >
              severityRank(existing.severity as IncidentSeverity)
            ? (input.severity as prismaPkg.IncidentSeverity)
            : existing.severity,
      // STATUS IS WRITTEN ONLY BY A REOPEN. OBSERVATION_ONLY,
      // PRESERVE_ACKNOWLEDGED and PRESERVE_SUPPRESSED all leave it alone,
      // which is the whole correction: an observation records that the
      // condition is still true and says nothing about who owns it or who
      // silenced it.
      ...(reopening
        ? {
            status: prismaPkg.IncidentStatus.OPEN,
            resolvedAtUtc: null,
            resolvedByUserId: null,
            resolutionNote: null,
            // CURRENT-CYCLE acknowledgement only. The `acknowledged` events
            // from the previous cycle stay in the history untouched: the row
            // says nobody owns THIS occurrence, and the history still says
            // who owned the last one.
            acknowledgedAtUtc: null,
            acknowledgedByUserId: null,
          }
        : {}),
    };
    // Captured BEFORE the write, so anything downstream reads the state the
    // decision was made against rather than the state it produced.
    existingStatusBeforeWrite = existing.status;
    // CAP-6 — the compare-and-set and the read of the row it produced are ONE
    // statement (`UPDATE … WHERE id AND status … RETURNING`). They were an
    // `updateMany` (which Prisma runs inside its own BEGIN/COMMIT) and then a
    // separate full-row read: five statements for every condition a sweep
    // re-observes, measured as the largest share of a sweep. The predicate is
    // unchanged; "no row in that status" (P2025) is still a lost race, and the
    // row returned is exactly the row this write produced.
    const cas = await client.operationalIncident.update({
      where: { id: existing.id, status: existing.status },
      data,
    }).catch((err: unknown) => {
      if (isRecordNotFound(err)) return null;
      throw err;
    });
    if (!cas) {
      casAttempts += 1;
      if (casAttempts >= 3) {
        throw new Error("operational_incident_concurrent_transition");
      }
      existing = await readExisting();
      continue;
    }
    row = cas;
    created = false;
    bump(
      reopening
        ? "operational_incident_reopened"
        : stateReobservation
          ? "operational_incident_reobserved"
          : "operational_incident_increment",
    );
    break;
  }
  if (!row) {
    // The row the observation raced vanished between reads. Never report an
    // observation as recorded when nothing was written.
    throw new Error("operational_incident_observation_lost");
  }

  // A state re-observation changed nothing anyone needs to read about: no
  // event, no notification of "it happened again" (it did not).
  if (stateReobservation) {
    return { created, incident: row };
  }

  // Persist the event-history row.
  //
  // THE EVENT NAMES THE TRANSITION. A reopen arriving in the history as an
  // `increment` is the defect this correction removes: an operator reading the
  // timeline could not tell that their resolution had been undone, or why.
  const eventType = created
    ? "opened"
    : decisionIsReopen(decision)
      ? REOPENED_EVENT
      : decision === "PRESERVE_SUPPRESSED"
        ? OCCURRENCE_WHILE_SUPPRESSED_EVENT
        : existingStatusBeforeWrite === prismaPkg.IncidentStatus.RESOLVED
          ? OCCURRENCE_AFTER_RESOLUTION_EVENT
          : "increment";
  const reopenReason = reopenReasonFor(decision);
  try {
    await client.operationalIncidentEvent.create({
      data: {
        incidentId: row.id,
        eventType,
        safeMessage:
          decision === "PRESERVE_SUPPRESSED"
            ? "The condition is still true. It remains suppressed by operator decision."
            : reopenReason === "SOURCE_RECURRENCE"
              ? "The source reported this condition again after it had recovered. Reopened as a new operational cycle; the previous cycle history is unchanged."
              : reopenReason === "ACTIVE_SOURCE_AFTER_LEGACY_MANUAL_RESOLUTION"
                ? "The source still reports this condition, and the previous resolution was not a recorded source recovery. Reopened once, explicitly; the previous resolution and its note remain in the history."
                : safeSummary,
        metadataJson: (reopenReason
          ? { ...(sanitisedMetadata ?? {}), reopenReason, decision }
          : sanitisedMetadata) as prismaPkg.Prisma.InputJsonValue | undefined,
      },
    });
  } catch {
    /* best-effort */
  }

  /**
   * THE SLA PROMISE.
   *
   * Opened when a condition QUALIFIES: on first observation, and again when a
   * resolved or suppressed condition recurs. A re-fire of a condition that is
   * still open does NOT restart it — the cycle service refuses that, because
   * a promise about one occurrence cannot be reset by the same occurrence
   * happening again.
   *
   * Deliberately outside the event try/catch above and deliberately awaited:
   * a condition recorded WITHOUT its promise would read as UNTRACKED_LEGACY
   * forever, which is a permanent hole in the record rather than a transient
   * failure. Its own errors are swallowed for the same reason the event write
   * swallows its own — an SLA bookkeeping fault must not lose the observation
   * of the condition itself.
   */
  // A REOPEN is a new qualification; nothing else is.
  //
  // A suppressed condition re-firing is deliberately excluded: suppression
  // silences notification without stopping the clock, so its cycle is still
  // LIVE and `openSlaCycle` would decline anyway. Naming it here would suggest
  // a new promise begins when a silenced condition re-fires, and it does not —
  // the original promise was never discharged.
  const reopened = !created && decisionIsReopen(decision);
  // Read once so the captured pre-write status is not an unused binding; the
  // decision above is what the SLA follows.
  void existingStatusBeforeWrite;
  // A workspace-less condition gets no cycle: an SLA promise is a promise BY
  // a workspace, and one with no tenant has nobody to have made it.
  const cycleTeamId = row.teamId ?? input.teamId ?? null;
  if ((created || reopened) && cycleTeamId) {
    try {
      const { openSlaCycle, closeSlaCycle } = await import(
        "../operations/incident-sla-cycle.service.js"
      );
      // A reopen closes whatever cycle is still live before starting the new
      // one. `openSlaCycle` declines while a live cycle exists, so without this
      // a legacy row whose resolution never closed its cycle would reopen with
      // no new promise at all — the reopen would be recorded and the
      // commitment would silently still be the old one.
      if (reopened) {
        await closeSlaCycle({ incidentId: row.id, reason: "REOPENED" }, client);
      }
      await openSlaCycle(
        {
          teamId: cycleTeamId,
          incidentId: row.id,
          severity: row.severity,
          // Measured from the instant the occurrence was OBSERVED, not from
          // now: the two differ under retry and backlog, and the observation
          // is the one the workspace made a promise about.
          startedAtUtc: reopened ? row.lastSeenAtUtc : row.firstSeenAtUtc,
        },
        client,
      );
    } catch {
      /* best-effort; never loses the condition itself */
    }
  }

  // Update gauges.
  await refreshIncidentGaugesThrottled(client);

  return { created, incident: row };
}

function severityRank(s: IncidentSeverity): number {
  switch (s) {
    case "INFO":
      return 1;
    case "WARNING":
      return 2;
    case "HIGH":
      return 3;
    case "CRITICAL":
      return 4;
  }
}

// -----------------------------------------------------------------------------
// SOURCE RECOVERY — a condition that stopped being true closes itself
// -----------------------------------------------------------------------------

/**
 * RESOLVE ONE CONDITION BECAUSE ITS SOURCE RECOVERED.
 *
 * Threshold conditions had NO recovery path at all. Only per-record integrity
 * conditions were ever auto-resolved, so a report backlog that a workspace
 * worked all the way down to zero stayed OPEN — because the only thing that
 * could close it was an operator pressing a button the source contradicted.
 * Discovery simply stopped re-recording it, and a condition nobody re-records
 * looks exactly like a condition nobody has got to yet.
 *
 * The transition goes through the SHARED authority, so recovery behaves here
 * exactly as it does for an integrity condition: it closes OPEN, ACKNOWLEDGED
 * and SUPPRESSED alike, because domain truth outranks both ownership and
 * silencing, and leaving a suppressed-but-fixed condition suppressed would
 * make the next genuine failure read as a continuation of the old one.
 *
 * Idempotent. A condition already RESOLVED is left exactly as it is — no
 * second event, no second cycle close — because `decideObservationTransition`
 * answers OBSERVATION_ONLY for it.
 *
 * `acknowledgedAtUtc` / `acknowledgedByUserId` are DELIBERATELY untouched. Who
 * took this on is part of what happened to it, and a resolution is not a
 * reason to forget; only a genuine reopen clears them, and it starts a new
 * cycle that nobody owns yet.
 */
export async function resolveConditionFromSourceRecovery(
  input: {
    /** The workspace, or null together with `platform: true`. */
    teamId: string | null;
    /** Resolve a PLATFORM-scoped condition (OPS-009 / OPS-022 / OPS-027). */
    platform?: boolean;
    fingerprint: string;
    /** Operator-safe. Says what was observed, never how it was queried. */
    safeMessage: string;
    /** The value that was observed, for the metric snapshot and the event. */
    metric?: ConditionMetricSnapshot | null;
    now?: Date;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{ resolved: boolean }> {
  const now = input.now ?? new Date();
  if (!input.platform && !input.teamId) return { resolved: false };
  const existing = await client.operationalIncident.findFirst({
    where: input.platform
      ? { ...platformIncidentWhere(), fingerprint: input.fingerprint }
      : { ...workspaceIncidentWhere(input.teamId!), fingerprint: input.fingerprint },
    select: { id: true, status: true, metricSnapshot: true, severity: true },
  });
  if (!existing) return { resolved: false };
  return closeConditionRowFromSourceRecovery(
    existing,
    { safeMessage: input.safeMessage, metric: input.metric, now },
    client,
  );
}

/** The ONE close path for a source-recovery resolution of a row already read. */
async function closeConditionRowFromSourceRecovery(
  existing: { id: string; status: prismaPkg.IncidentStatus; metricSnapshot: unknown },
  input: { safeMessage: string; metric?: ConditionMetricSnapshot | null; now: Date },
  client: PrismaClient,
): Promise<{ resolved: boolean }> {
  const now = input.now;
  const decision = decideObservationTransition({
    currentStatus: existing.status as IncidentTransitionStatus,
    observation: "SOURCE_RECOVERED" satisfies SourceObservation,
  });
  if (decision !== "AUTO_RESOLVE_SOURCE_RECOVERY") return { resolved: false };

  // The recovered value is recorded too — a resolved backlog reads "0 records"
  // rather than keeping whatever number it was carrying when it was last
  // above the line.
  const previousMetric = decodeConditionMetric(existing.metricSnapshot);
  const nextMetric =
    input.metric == null
      ? undefined
      : buildConditionMetric({
          currentValue: input.metric.currentValue,
          thresholdValue: input.metric.thresholdValue,
          criticalThresholdValue: input.metric.criticalThresholdValue,
          unit: input.metric.unit,
          observedAtUtc: new Date(input.metric.observedAtUtc),
          truncated: input.metric.truncated,
          affectedEntityType: input.metric.affectedEntityType,
          previous: previousMetric,
        });

  // COMPARE-AND-SET on the status the decision was made against. A
  // re-observation that reopened the row, or an operator transition, between
  // the read and this write leaves it untouched: a recovery decided on stale
  // state must never close a condition that is live again.
  const cas = await client.operationalIncident.updateMany({
    where: { id: existing.id, status: existing.status },
    data: {
      status: prismaPkg.IncidentStatus.RESOLVED,
      resolvedAtUtc: now,
      // No human resolver is fabricated for a domain-truth resolution.
      resolvedByUserId: null,
      resolutionNote: clipSafeSummary(input.safeMessage),
      ...(nextMetric === undefined
        ? {}
        : { metricSnapshot: nextMetric as prismaPkg.Prisma.InputJsonValue }),
    },
  });
  if (cas.count !== 1) return { resolved: false };

  await client.operationalIncidentEvent
    .create({
      data: {
        incidentId: existing.id,
        // The SAME event type the integrity resolver writes, because it is the
        // same fact. `readResolutionOrigin` reads it as SOURCE_RECOVERY, so a
        // later recurrence reopens as a genuine recurrence rather than as the
        // conservative legacy reopen.
        eventType: RESOLVED_BY_DOMAIN_TRUTH_EVENT,
        safeMessage: clipSafeSummary(input.safeMessage),
        metadataJson: {
          previousStatus: existing.status,
          currentValue: input.metric?.currentValue ?? null,
          thresholdValue: input.metric?.thresholdValue ?? null,
        } as prismaPkg.Prisma.InputJsonValue,
      },
    })
    .catch(() => null);

  // CLOSE THE PROMISE. A condition resolved from source truth discharges its
  // SLA cycle exactly as an operator resolution does; leaving the cycle live
  // would make a recovered condition read as still owing a commitment, and
  // would make `openSlaCycle` decline the next genuine recurrence.
  await import("../operations/incident-sla-cycle.service.js")
    .then((cycles) =>
      cycles.closeSlaCycle({ incidentId: existing.id, reason: "RESOLVED" }, client),
    )
    .catch(() => null);

  bump("operational_incident_resolved");
  return { resolved: true };
}

/** The most superseded-scope copies one sweep tick closes; the rest wait for the next tick. */
export const SUPERSEDED_SCOPE_COPY_SWEEP_LIMIT = 200;

/**
 * OA-46 — CLOSE THE OLD-SCOPE COPIES OF A PLATFORM CONDITION WHEN ITS SOURCE RECOVERS.
 *
 * A source that is ONE platform condition today (`platform.worker_heartbeat_stale`)
 * was once written once PER WORKSPACE, under a legacy fingerprint
 * (`dashboard:worker:heartbeat_stale:<workspace>`). The writer moved to the
 * platform scope; its recovery call (`resolveConditionFromSourceRecovery` with
 * `platform: true`) selects exactly the one platform row by fingerprint, and the
 * workspace sweep excludes platform-internal sources. So the copies written
 * before the move had NO recovery path left: production held 33 of them, OPEN
 * and CRITICAL, two months after the heartbeat came back.
 *
 * They state the same fact as the platform row, so the same positive recovery
 * observation closes them, through the same close path (compare-and-set,
 * `resolved_by_domain_truth` event, SLA cycle closed). Called ONLY by the
 * source's own writer, in the sweep tick, and ONLY when its probe answered
 * RECOVERED. Selection is by the source's declared id (outside the platform
 * scope) or its declared legacy fingerprint prefixes — never by age, never by
 * tenant. Bounded per tick, oldest first. A retired source declares no
 * recovery, so this refuses it: nothing here can close a condition nobody
 * observed recovering.
 */
export async function resolveSupersededScopeCopiesFromSourceRecovery(
  input: { sourceId: string; safeMessage: string; now?: Date; limit?: number },
  client: PrismaClient = defaultPrisma,
): Promise<{ examined: number; resolved: number; truncated: boolean }> {
  const lifecycle = lifecycleForSourceId(input.sourceId);
  if (
    !lifecycle ||
    lifecycle.discoveryState !== "ACTIVE" ||
    lifecycle.resolutionAuthority !== "SOURCE_TRUTH" ||
    lifecycle.recoveryPolicy !== "PROBE_AUTO_RESOLVE"
  ) {
    return { examined: 0, resolved: 0, truncated: false };
  }
  const now = input.now ?? new Date();
  const take = Math.max(
    1,
    Math.min(input.limit ?? SUPERSEDED_SCOPE_COPY_SWEEP_LIMIT, SUPERSEDED_SCOPE_COPY_SWEEP_LIMIT),
  );
  const legacyPrefixes: string[] = [];
  for (const f of lifecycle.legacyFingerprints) {
    if (f.kind === "PREFIX") legacyPrefixes.push(`${f.prefix}:`);
  }
  const rows = await client.operationalIncident.findMany({
    where: {
      status: {
        in: [
          prismaPkg.IncidentStatus.OPEN,
          prismaPkg.IncidentStatus.ACKNOWLEDGED,
          prismaPkg.IncidentStatus.SUPPRESSED,
        ],
      },
      // Never the platform row itself: its own recovery call owns it.
      NOT: platformIncidentWhere(),
      OR: [
        { sourceId: input.sourceId },
        // A row written before `source_id` existed carries NULL there.
        ...legacyPrefixes.map((prefix) => ({ sourceId: null, fingerprint: { startsWith: prefix } })),
      ],
    },
    select: { id: true, status: true, metricSnapshot: true },
    orderBy: [{ firstSeenAtUtc: "asc" }, { id: "asc" }],
    take: take + 1,
  });
  const page = rows.slice(0, take);
  let resolved = 0;
  for (const row of page) {
    const r = await closeConditionRowFromSourceRecovery(row, { safeMessage: input.safeMessage, now }, client);
    if (r.resolved) resolved += 1;
  }
  return { examined: page.length, resolved, truncated: rows.length > take };
}

/**
 * FLAG A CONDITION'S METRIC AS STALE, because its observation failed.
 *
 * The values stay. They were true when they were read, and the honest thing to
 * say about a read that did not happen is that it did not happen — not zero,
 * which would render as recovery, and not absence, which would render as a
 * condition that never had a number.
 *
 * Writes NOTHING when the row carries no metric, and nothing when it is
 * already flagged: this runs on every failed sweep and must not churn rows.
 */
export async function markConditionObservationStale(
  input: { teamId: string; fingerprint: string },
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  try {
    const existing = await client.operationalIncident.findFirst({
      where: {
        ...workspaceIncidentWhere(input.teamId),
        fingerprint: input.fingerprint,
      },
      select: { id: true, metricSnapshot: true },
    });
    if (!existing) return;
    const previous = decodeConditionMetric(existing.metricSnapshot);
    const stale = markConditionMetricStale(previous);
    if (!stale || stale === previous) return;
    await client.operationalIncident.update({
      where: { id: existing.id },
      data: { metricSnapshot: stale as prismaPkg.Prisma.InputJsonValue },
    });
  } catch {
    /* best-effort; a bookkeeping flag must never lose a sweep */
  }
}

// -----------------------------------------------------------------------------
// Operator actions
// -----------------------------------------------------------------------------

export type IncidentActorContext = {
  actorUserId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  resolutionNote?: string | null;
  /** OPS-030 — why notifications for this condition are being stopped. */
  suppressionReason?: string | null;
};

/** OPS-030 — the shortest reason that can say anything. */
export const SUPPRESSION_REASON_MIN = 3;

/**
 * WHICH incident a transition is allowed to find (ADM-011).
 *
 * `WORKSPACE` is the tenant path and is unchanged: the workspace predicate is
 * in the WHERE clause, so a cross-workspace id is simply not found. Callers
 * that omit `scope` get it, which keeps every existing tenant call site correct
 * without edit.
 *
 * `PLATFORM_ADMIN` looks up by id alone. It is reachable ONLY from routes behind
 * `requirePlatformAdmin`, where the platform gate IS the authorization boundary
 * — the same contract every other `/v1/admin/*` route carries. It does not
 * relax any transition rule; it only widens what can be located.
 */
export type IncidentTransitionTarget =
  | { incidentId: string; teamId: string; scope?: "WORKSPACE" }
  | { incidentId: string; teamId?: undefined; scope: "PLATFORM_ADMIN" };

export async function acknowledgeIncident(
  input: IncidentTransitionTarget & IncidentActorContext,
  client: PrismaClient = defaultPrisma,
): Promise<prismaPkg.OperationalIncident> {
  return transitionIncident(
    input,
    prismaPkg.IncidentStatus.ACKNOWLEDGED,
    "acknowledged",
    client,
  );
}

export async function resolveIncident(
  input: IncidentTransitionTarget & IncidentActorContext,
  client: PrismaClient = defaultPrisma,
): Promise<prismaPkg.OperationalIncident> {
  return transitionIncident(
    input,
    prismaPkg.IncidentStatus.RESOLVED,
    "resolved",
    client,
  );
}

export async function suppressIncident(
  input: IncidentTransitionTarget & IncidentActorContext,
  client: PrismaClient = defaultPrisma,
): Promise<prismaPkg.OperationalIncident> {
  return transitionIncident(
    input,
    prismaPkg.IncidentStatus.SUPPRESSED,
    "suppressed",
    client,
  );
}

/**
 * OPS-030 — RESUME NOTIFICATIONS: the authorized way back from a suppression.
 *
 * SUPPRESSED -> OPEN was always an allowed transition in the shared table, but
 * nothing offered it, so a silenced condition could only come back by
 * recurring. The same transition authority, event and audit as every other
 * move; a fresh SLA promise starts now, because the suppressed span was never
 * a period anyone was being held to.
 */
export async function unsuppressIncident(
  input: IncidentTransitionTarget & IncidentActorContext,
  client: PrismaClient = defaultPrisma,
): Promise<prismaPkg.OperationalIncident> {
  const existing = await client.operationalIncident.findFirst({
    where:
      input.scope === "PLATFORM_ADMIN"
        ? { id: input.incidentId }
        : { id: input.incidentId, ...workspaceIncidentWhere(input.teamId) },
    select: { status: true },
  });
  if (!existing) throw new IncidentError("incident_not_found");
  // Only a SUPPRESSED condition can be resumed; RESOLVED -> OPEN is a
  // recurrence, which only the source may declare.
  if (existing.status !== prismaPkg.IncidentStatus.SUPPRESSED) {
    throw new IncidentError("invalid_status_transition");
  }
  return transitionIncident(input, prismaPkg.IncidentStatus.OPEN, "unsuppressed", client);
}

/**
 * Phase 32.8C control plane — assignIncident.
 *
 * Sets `assignedOperatorUserId` + `assignedByUserId` + `assignedAtUtc`.
 * Does NOT change `status`. Audited via the platform audit log. Idempotent:
 * re-assigning to the same operator updates `assignedAtUtc` only.
 */
/**
 * Assign, REASSIGN or UNASSIGN a condition's operator.
 *
 * CLOSURE PASS (2026-08-22) — `assigneeUserId: null` is UNASSIGN.
 *
 * One column, one transition, one authorization path. A separate /unassign
 * endpoint would have given the same state change a second gate to keep in
 * step with this one, which is how the two drift.
 *
 * ATTRIBUTION SURVIVES. Unassigning clears the CURRENT owner and leaves the
 * history intact: the `assigned` / `unassigned` events stay on the incident,
 * so "who had this, and when did they give it up" is still answerable after
 * the person has left the workspace entirely.
 */
type AssignIncidentInput = {
  /** NULL unassigns. */
  assigneeUserId: string | null;
} & IncidentTransitionTarget &
  IncidentActorContext;

export async function assignIncident(
  input: AssignIncidentInput,
  client: PrismaClient = defaultPrisma,
): Promise<prismaPkg.OperationalIncident> {
  // Members re-audit B5 — the eligibility decision and the write are ONE
  // transaction (the caller's when it already is one), so the placement the
  // assignee relies on stays share-locked until the assignment commits.
  return withinAssignmentWrite(client, (tx) => assignIncidentWithin(input, tx));
}

async function assignIncidentWithin(
  input: AssignIncidentInput,
  client: PrismaClient,
): Promise<prismaPkg.OperationalIncident> {
  // ADM-011 — same two lookup scopes as `transitionIncident`, same reason. The
  // assignment write, the event and the audit below are shared.
  const existing = await client.operationalIncident.findFirst({
    where:
      input.scope === "PLATFORM_ADMIN"
        ? { id: input.incidentId }
        : { id: input.incidentId, ...workspaceIncidentWhere(input.teamId) },
  });
  if (!existing) throw new IncidentError("incident_not_found");
  // Captured BEFORE the write, so the audit event can record what the
  // assignment actually changed rather than only where it landed.
  const previousAssigneeUserId = existing.assignedOperatorUserId;
  const isUnassign = input.assigneeUserId === null;
  // The ONE eligibility rule for every assignment path — tenant route,
  // platform console and bulk alike: an ACTIVE member of the condition's own
  // workspace, access not expired, whose role holds the Operations permission.
  // A suspended, revoked or expired member, or anybody for a workspace-less
  // condition, is refused here rather than at whichever caller remembered.
  // Members re-audit B4/B5 — reach to the condition's evidence and placement
  // are part of the same decision, asked inside this write's transaction.
  if (!isUnassign) {
    const { isAssignableOperator } = await import(
      "../operations/assignable-operators.service.js"
    );
    const workspaceOperator =
      existing.teamId != null &&
      (await isAssignableOperator(
        {
          teamId: existing.teamId,
          userId: input.assigneeUserId!,
          evidenceId: existing.relatedEvidenceId ?? null,
        },
        client,
        { inTransaction: true },
      ));
    // From the PLATFORM console a condition may also be handed to a confirmed
    // platform administrator — the people who act there. Never from a tenant
    // route, which offers workspace operators only.
    const platformOperator =
      !workspaceOperator &&
      input.scope === "PLATFORM_ADMIN" &&
      (await import("../platform-admin.service.js")
        .then((m) => m.resolvePlatformAdmin(input.assigneeUserId!))
        .then((d) => d.allowed === true)
        .catch(() => false));
    if (!workspaceOperator && !platformOperator) {
      throw new IncidentError("invalid_assignee");
    }
  }
  const updated = await client.operationalIncident.update({
    where: { id: existing.id },
    data: {
      assignedOperatorUserId: input.assigneeUserId,
      // On unassign the actor and timestamp are cleared too: leaving them
      // would render as "assigned by X at T" beside an empty owner.
      assignedByUserId: isUnassign ? null : input.actorUserId,
      assignedAtUtc: isUnassign ? null : new Date(),
    },
  });
  // Re-audit 4, R4-3 — this runs in the assignment's transaction, where a
  // swallowed insert failure would still abort it: the event commits or rolls
  // back with the assignment.
  await client.operationalIncidentEvent.create({
    data: {
      incidentId: updated.id,
      eventType: isUnassign ? "unassigned" : "assigned",
      safeMessage: isUnassign
        ? "Condition returned to the unassigned queue."
        : `Condition assigned to operator ${input.assigneeUserId!.slice(0, 8)}.`,
    },
  });
  bump("operational_incident_assigned");

  await emitTenantAudit(
    {
      action: isUnassign
        ? "observability.incident.unassigned"
        : "observability.incident.assigned",
      outcome: "success",
      sourceApp: "API",
      actorUserId: input.actorUserId,
      actorAuthority: actingAuthority(input),
      workspaceId: existing.teamId,
      resourceType: "operational_incident",
      resourceId: updated.id,
      /*
       * PHASE 5 §3 (family E) — THE ASSIGNEE IS NOT THE ACTOR.
       *
       * An assignment names two people and they are almost never the same
       * one: the operator who triaged, and the operator now responsible. A
       * row that recorded only "assigned" and a user id could not say which
       * of the two it meant, and reading it the wrong way sends an incident
       * review to the wrong person.
       *
       * `actorUserId` is who moved it; the assignee is the STATE.
       */
      targetDisplay: existing.title ?? `Incident ${existing.fingerprint.slice(0, 12)}`,
      previousState: previousAssigneeUserId
        ? `ASSIGNED_${previousAssigneeUserId.slice(0, 8)}`
        : "UNASSIGNED",
      requestedState: isUnassign
        ? "UNASSIGNED"
        : `ASSIGNED_${input.assigneeUserId!.slice(0, 8)}`,
      resultingState: updated.assignedOperatorUserId
        ? `ASSIGNED_${updated.assignedOperatorUserId.slice(0, 8)}`
        : "UNASSIGNED",
      reasonCode: isUnassign ? "OPERATOR_UNASSIGNED" : "OPERATOR_ASSIGNED",
      metadata: {
        // The full transition, so the audit answers "who moved this, from
        // whom, to whom" rather than only naming the destination.
        assigneeUserId: input.assigneeUserId,
        previousAssigneeUserId,
        fingerprint: existing.fingerprint,
        severity: existing.severity,
        category: existing.category,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
      },
    },
    client,
  );

  return updated;
}

/**
 * WHAT DOES THIS CONDITION'S OWN SOURCE SAY, RIGHT NOW?
 *
 * Routed through the canonical contract: the condition's source is resolved
 * from its FINGERPRINT first (category cannot do this job — four sources write
 * WORKER and three unrelated writers put conditions under REPORT), and the
 * source's declared `activityProbeKey` selects the observation.
 *
 * The probe is the SAME observation discovery uses. That is the point: if the
 * sweep would reopen a condition seconds after an operator closed it, the
 * close is refused up front instead of being accepted and silently undone.
 *
 * A source that cannot be read answers UNKNOWN, which refuses. "We could not
 * check" is not "it is fine".
 */
export async function probeConditionActivity(
  incident: {
    sourceId?: string | null;
    category: string;
    fingerprint: string;
    teamId: string;
  },
  client: PrismaClient,
): Promise<SourceActivity> {
  try {
    const { lifecycle } = resolveConditionSource(incident);
    if (lifecycle.activityProbeKey === "NONE") return "UNKNOWN";
    const probes = await import("../operations/operations-source-probes.js");
    const ctx = await probes.buildProbeContext({
      teamId: incident.teamId,
      fingerprint: incident.fingerprint,
      client,
    });
    const observation = await probes.probeSource(
      lifecycle.activityProbeKey,
      ctx,
    );
    return observation.activity;
  } catch {
    return "UNKNOWN";
  }
}

/**
 * 2026-12-01 — the ACTIVE review escalation a `review.escalation` condition
 * stands for, or null. The same rule as the source probe
 * (`observeReviewWorkflowOpen`): the fingerprint names (reason, workflow); the
 * condition is live while an escalation for that pair is active and the
 * review itself is not closed.
 */
const REVIEW_ESCALATION_FINGERPRINT = /^review-escalation:([A-Z_]+):([0-9a-f-]{36})$/i;

async function activeReviewEscalationBehind(
  incident: { sourceId: string | null; fingerprint: string },
  teamId: string,
  client: PrismaClient,
): Promise<{ id: string; status: string } | null> {
  const m = REVIEW_ESCALATION_FINGERPRINT.exec(incident.fingerprint);
  if (!m || (incident.sourceId && incident.sourceId !== "review.escalation")) return null;
  try {
    const row = await client.reviewEscalation.findFirst({
      where: {
        teamId,
        reason: m[1]!,
        workflowId: m[2]!,
        status: { in: ["OPEN", "ACKNOWLEDGED", "REASSIGNED"] },
        workflow: { status: { notIn: ["CLOSED", "APPROVED_INTERNAL"] } },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true },
    });
    return row ? { id: row.id, status: String(row.status) } : null;
  } catch {
    return null;
  }
}

/**
 * The review escalations a `review.escalation` condition belongs to, each with
 * ITS OWN status (newest first, bounded), for the Operations cross-link. Only
 * escalations whose review the reader can open are named.
 */
export async function reviewEscalationsForIncident(
  incident: { id: string; teamId: string | null; sourceId: string | null; fingerprint: string },
  viewerUserId: string | null,
  client: PrismaClient = defaultPrisma,
): Promise<Array<{ id: string; status: string; workflowId: string }>> {
  if (!incident.teamId) return [];
  const m = REVIEW_ESCALATION_FINGERPRINT.exec(incident.fingerprint);
  if (!m && incident.sourceId !== "review.escalation") return [];
  try {
    const rows = await client.reviewEscalation.findMany({
      where: {
        teamId: incident.teamId,
        OR: [{ incidentId: incident.id }, ...(m ? [{ reason: m[1]!, workflowId: m[2]! }] : [])],
        ...(viewerUserId ? { workflow: { evidence: evidenceVisibleThroughCasesWhere(viewerUserId) } } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 5,
      select: { id: true, status: true, workflowId: true },
    });
    return rows.map((r) => ({ id: r.id, status: String(r.status), workflowId: r.workflowId }));
  } catch {
    return [];
  }
}

/**
 * The authority the actor acted UNDER, for the tenant audit: a workspace
 * member using their own Operations permissions, or a platform administrator
 * acting from the platform console. Both used to be recorded as PLATFORM_OPS,
 * which made the two indistinguishable in the tenant's own audit log.
 */
function actingAuthority(input: { scope?: string }): "WORKSPACE_OPERATOR" | "PLATFORM_ADMIN" {
  return input.scope === "PLATFORM_ADMIN" ? "PLATFORM_ADMIN" : "WORKSPACE_OPERATOR";
}

async function transitionIncident(
  input: IncidentTransitionTarget & IncidentActorContext,
  next: prismaPkg.IncidentStatus,
  eventType: "acknowledged" | "resolved" | "suppressed" | "unsuppressed",
  client: PrismaClient,
): Promise<prismaPkg.OperationalIncident> {
  // ADM-011 (2026-08-27) — ONE transition authority, TWO lookup scopes.
  //
  // Only the WHERE clause differs. Everything below it — the allowed-transition
  // table, the source-truth resolution probe, the SLA-cycle close, the event
  // write and the audit — is shared, because a platform operator resolving a
  // condition must obey exactly the rules a workspace operator does. A separate
  // platform mutator would have been a second lifecycle to keep in step with
  // this one, which is how the two drift.
  //
  // PLATFORM scope deliberately drops `platformInternalExclusion()` as well as
  // the tenant predicate: a `platform.worker_heartbeat_stale` condition is
  // written per-workspace but owned by nobody, so it was invisible to every
  // tenant surface AND unactionable from the platform one. That is the class of
  // condition this scope exists to let someone close.
  const existing = await client.operationalIncident.findFirst({
    where:
      input.scope === "PLATFORM_ADMIN"
        ? { id: input.incidentId }
        : { id: input.incidentId, ...workspaceIncidentWhere(input.teamId) },
  });
  if (!existing) throw new IncidentError("incident_not_found");

  // The condition's OWN tenant, taken from the row rather than from the caller.
  // In WORKSPACE scope the two are identical by construction — the predicate
  // matched on it. In PLATFORM_ADMIN scope the caller supplied none, and for a
  // PLATFORM or LEGACY_UNSCOPED condition there is none to supply.
  const subjectTeamId: string | null = existing.teamId ?? null;
  // Where the condition's SOURCE is read — the subject's workspace, or for a
  // LEGACY_UNSCOPED record condition that record's workspace (2026-09-29).
  const probeTeamId: string | null =
    subjectTeamId ?? (await resolveIncidentSourceWorkspace(existing, client));

  if (
    !isAllowedIncidentStatusTransition(
      existing.status as IncidentStatus,
      next as IncidentStatus,
    )
  ) {
    throw new IncidentError("invalid_status_transition");
  }
  // The source's DECLARED suppression policy, enforced.
  if (
    next === prismaPkg.IncidentStatus.SUPPRESSED &&
    resolveConditionSource({
      sourceId: existing.sourceId,
      category: existing.category,
      fingerprint: existing.fingerprint,
    }).lifecycle.suppressionPolicy === "SUPPRESSION_NOT_OFFERED"
  ) {
    throw new IncidentError("SUPPRESSION_NOT_OFFERED");
  }

  // ---------------------------------------------------------------------
  // 2026-12-01 — A REVIEW ESCALATION'S CONDITION FOLLOWS THE ESCALATION.
  //
  // A `review.escalation` condition is the operational echo of a review
  // escalation that is managed in Monitoring. While that escalation is active
  // the condition can be neither resolved (the source probe already refused
  // that) nor suppressed here — suppressing it left Operations reading
  // "Suppressed" beside a Monitoring escalation still "Open". The refusal
  // names the escalation so the operator is sent to where it is handled; the
  // condition closes on its own, in the same request, when the escalation is
  // resolved or suppressed there. Nothing here touches the review.
  // ---------------------------------------------------------------------
  if (
    (next === prismaPkg.IncidentStatus.SUPPRESSED || next === prismaPkg.IncidentStatus.RESOLVED) &&
    probeTeamId !== null
  ) {
    const blocking = await activeReviewEscalationBehind(existing, probeTeamId, client);
    if (blocking) {
      throw new IncidentError(CONDITION_STILL_ACTIVE, {
        reason: "review_escalation_active",
        escalationId: blocking.id,
        escalationStatus: blocking.status,
      });
    }
  }

  // ---------------------------------------------------------------------
  // THE SOURCE OWNS ITS OWN RESOLUTION.
  //
  // Accepting a resolution the source contradicts was worse than refusing it:
  // the row read RESOLVED until the next sweep, which reopened it with no
  // explanation, and the operator learned that the button does not mean
  // anything. The refusal happens BEFORE any write, so a refused resolve
  // leaves status, timestamps, note, events and SLA cycles exactly as they
  // were.
  //
  // Which conditions this applies to is declared by the condition's own
  // SOURCE — resolved from its fingerprint through the canonical lifecycle
  // contract — and never derived here from a category list, a severity or a
  // plan name. The category-keyed version of this rule is exactly what let a
  // 26-record report backlog be declared over while all 26 records were still
  // above the threshold.
  //
  // The probe runs ONLY for SOURCE_TRUTH. An OPERATOR_DECISION condition is
  // not probed, because asking a technical question to gate a human judgement
  // would be inventing a fact; a NO_DIRECT_RESOLUTION condition is not probed
  // either, because the contract already refuses it.
  // ---------------------------------------------------------------------
  if (next === prismaPkg.IncidentStatus.RESOLVED) {
    const { lifecycle, match, diagnostic } = resolveConditionSource({
      // DECLARED FIRST. The fingerprint is consulted only for rows written
      // before `source_id` existed, and only where one shape means exactly
      // one source; anything else reaches the fail-closed contract.
      sourceId: existing.sourceId,
      category: existing.category,
      fingerprint: existing.fingerprint,
    });
    if (diagnostic) {
      // The condition is about to be REFUSED — the unregistered contract is
      // NO_DIRECT_RESOLUTION — and the gap is recorded where the people who
      // can register the source will see it.
      reportUnregisteredConditionSource({
        sourceId: existing.sourceId,
        category: existing.category,
        teamId: subjectTeamId,
        writer: "api.manualResolution",
      });
    }
    void match;
    const verdict = decideManualResolution({
      currentStatus: existing.status as IncidentTransitionStatus,
      authority: lifecycle.resolutionAuthority,
      requiresResolutionNote: lifecycle.requiresResolutionNote,
      // Trimmed, so whitespace is not a conclusion.
      hasResolutionNote:
        typeof input.resolutionNote === "string" &&
        input.resolutionNote.trim().length > 0,
      activity:
        lifecycle.resolutionAuthority === "SOURCE_TRUTH"
          ? // A SOURCE_TRUTH condition is resolvable only when its source can
            // be READ and says it has recovered. Every probe is workspace-
            // scoped, so a condition with no owning workspace (PLATFORM or
            // LEGACY_UNSCOPED) has nothing to probe — and "we could not check"
            // is UNKNOWN, which refuses. That is the same fail-closed answer an
            // unreadable source gets, reached the same way: it is deliberately
            // NOT a special case that lets a platform operator declare a
            // condition over without evidence.
            probeTeamId === null
            ? "UNKNOWN"
            : await probeConditionActivity(
                {
                  sourceId: existing.sourceId,
                  category: existing.category,
                  fingerprint: existing.fingerprint,
                  teamId: probeTeamId,
                },
                client,
              )
          : null,
      notApplicableDisposition: lifecycle.notApplicableDisposition,
    });
    const refusal = manualResolutionErrorCode(verdict);
    if (refusal) throw new IncidentError(refusal);
  }

  // OPS-030 — a suppression carries its reason, or does not happen.
  const suppressionReason =
    typeof input.suppressionReason === "string" ? input.suppressionReason.trim() : "";
  if (
    next === prismaPkg.IncidentStatus.SUPPRESSED &&
    suppressionReason.length < SUPPRESSION_REASON_MIN
  ) {
    throw new IncidentError("SUPPRESSION_REASON_REQUIRED");
  }

  const data: Record<string, unknown> = { status: next };
  if (next === prismaPkg.IncidentStatus.ACKNOWLEDGED) {
    data.acknowledgedAtUtc = new Date();
    data.acknowledgedByUserId = input.actorUserId;
  }
  if (next === prismaPkg.IncidentStatus.RESOLVED) {
    data.resolvedAtUtc = new Date();
    data.resolvedByUserId = input.actorUserId;
    data.resolutionNote =
      input.resolutionNote != null
        ? clipSafeSummary(input.resolutionNote)
        : null;
  }
  // COMPARE-AND-SET on the status every check above was made against. An
  // acknowledgement decided on OPEN must not overwrite a resolution the
  // recovery sweep wrote a moment ago, and a stale resolve must not close a
  // condition that has since reopened. A lost race is a 409, never a write.
  const cas = await client.operationalIncident.updateMany({
    where: { id: existing.id, status: existing.status },
    data,
  });
  if (cas.count !== 1) throw new IncidentError("CONDITION_STATE_CHANGED");
  const updated = await client.operationalIncident.findUniqueOrThrow({
    where: { id: existing.id },
  });
  try {
    await client.operationalIncidentEvent.create({
      data: {
        incidentId: updated.id,
        eventType,
        safeMessage:
          eventType === "resolved" && input.resolutionNote
            ? clipSafeSummary(input.resolutionNote)
            : next === prismaPkg.IncidentStatus.SUPPRESSED
              ? clipSafeSummary(`Notifications stopped by an operator: ${suppressionReason}`)
              : eventType === "unsuppressed"
                ? "Notifications resumed by an operator."
                : `Incident ${eventType} by operator.`,
      },
    });
  } catch {
    /* best-effort */
  }

  /**
   * THE SLA CYCLE FOLLOWS THE LIFECYCLE.
   *
   * Each transition latches whatever deadlines have already passed BEFORE it
   * records the transition, so a breach is written at the moment it is
   * observed rather than inferred later from a clock that has moved on.
   *
   * Acknowledgement stops only the acknowledgement clock. Resolution closes
   * the cycle. Suppression closes it too, but keeps the latched breach flags —
   * silencing a condition is an instruction about notification, not a way to
   * un-miss a deadline.
   */
  try {
    const cycles = await import("../operations/incident-sla-cycle.service.js");
    if (next === prismaPkg.IncidentStatus.ACKNOWLEDGED) {
      await cycles.recordSlaAcknowledgement({ incidentId: updated.id }, client);
    } else if (next === prismaPkg.IncidentStatus.RESOLVED) {
      await cycles.closeSlaCycle(
        { incidentId: updated.id, reason: "RESOLVED" },
        client,
      );
    } else if (next === prismaPkg.IncidentStatus.SUPPRESSED) {
      await cycles.suppressSlaCycle({ incidentId: updated.id }, client);
    } else if (eventType === "unsuppressed" && subjectTeamId) {
      // Suppression latched any breach but left the cycle live, so opening a
      // new one declined and the resumed condition inherited a deadline that
      // ran out while nobody was being notified. End that cycle — its breach
      // flags are kept in the history — and start the promise from now.
      await cycles.closeSlaCycle({ incidentId: updated.id, reason: "SUPPRESSED" }, client);
      await cycles.openSlaCycle(
        {
          teamId: subjectTeamId,
          incidentId: updated.id,
          severity: updated.severity,
          startedAtUtc: new Date(),
          actorUserId: input.actorUserId,
        },
        client,
      );
    }
  } catch {
    /* best-effort; never blocks an authorized transition */
  }

  if (next === prismaPkg.IncidentStatus.ACKNOWLEDGED)
    bump("operational_incident_acknowledged");
  if (next === prismaPkg.IncidentStatus.RESOLVED)
    bump("operational_incident_resolved");
  if (next === prismaPkg.IncidentStatus.SUPPRESSED)
    bump("operational_incident_suppressed");

  await emitTenantAudit(
    {
      action: `observability.incident.${eventType}`,
      outcome: "success",
      sourceApp: "API",
      actorUserId: input.actorUserId,
      /*
       * PHASE 5 §3 (family E) — AN OPERATOR ACKNOWLEDGED THIS, NOT THE
       * EVALUATOR.
       *
       * Incidents are RAISED by the detection evaluator and TRANSITIONED by
       * people, and the two appear in the same feed. Naming the authority on
       * the human transitions is what keeps them apart: an acknowledgement is
       * somebody taking responsibility, not the system observing something.
       */
      actorAuthority: actingAuthority(input),
      workspaceId: existing.teamId,
      resourceType: "operational_incident",
      resourceId: updated.id,
      targetDisplay: existing.title ?? `Incident ${existing.fingerprint.slice(0, 12)}`,
      // From the row read before the transition, to the row after it — never
      // from the status the caller asked for.
      previousState: existing.status,
      requestedState: next,
      resultingState: updated.status,
      reasonCode: `OPERATOR_${eventType.toUpperCase()}`,
      metadata: {
        fingerprint: existing.fingerprint,
        severity: existing.severity,
        category: existing.category,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        ...(next === prismaPkg.IncidentStatus.SUPPRESSED
          ? { suppressionReason: clipSafeSummary(suppressionReason) }
          : {}),
      },
    },
    client,
  );

  await refreshIncidentGaugesThrottled(client);
  return updated;
}

// -----------------------------------------------------------------------------
// Read + projections
// -----------------------------------------------------------------------------

/**
 * How the workbench asks for an ORDER.
 *
 * Every one of these resolves to an orderBy whose LAST key is `id`, so the
 * ordering is total. That is not tidiness: keyset pagination over a
 * non-deterministic order silently skips and repeats rows, and on a surface
 * whose job is "have we dealt with everything?" a skipped row is a condition
 * nobody ever sees.
 */
export type IncidentSort = "recent" | "severity" | "oldest" | "occurrences";

/**
 * Ownership filter.
 *
 * UNASSIGNED is a first-class value rather than `userId: null`, because
 * "nobody owns this" is the state a shared workspace triages from and it must
 * not be expressible only as the absence of a filter.
 */
export type IncidentOwnerFilter =
  | { kind: "ANY" }
  | { kind: "UNASSIGNED" }
  | { kind: "USER"; userId: string };

export type ListIncidentsInput = {
  /** One posture from the closed SLA vocabulary, or null for no SLA filter. */
  sla?: string | null;
  /** Injectable clock, so the predicate is testable against fixed instants. */
  now?: Date;
  teamId: string;
  /** `incidentInReach` for the reader. Required, so a list cannot forget it. */
  incidentReach: prismaPkg.Prisma.OperationalIncidentWhereInput;
  /**
   * One value of the status FILTER vocabulary (`INCIDENT_STATUS_FILTERS`).
   * Omitted means UNRESOLVED — the canonical open/acknowledged/suppressed set —
   * so resolved history is listed only when a caller asks for it.
   */
  status?: IncidentStatus | "UNRESOLVED" | "ALL";
  severity?: IncidentSeverity;
  category?: IncidentCategory;
  /**
   * Ownership. Resolved by the ROUTE — "assigned to me" becomes a concrete
   * user id before it reaches here, so this layer never has to know who is
   * asking and cannot accidentally scope a workspace read to a caller.
   */
  owner?: IncidentOwnerFilter;
  /**
   * Free-text over the operator-facing strings ONLY (title + safe summary).
   *
   * Deliberately not over `fingerprint`, `requestId` or `traceId`: those are
   * exact-match identifiers, and a substring search across them turns a typo
   * into a plausible-looking wrong row.
   */
  q?: string;
  sort?: IncidentSort;
  limit?: number;
  /**
   * PHASE 2.7 — keyset cursor. The `id` of the last row the caller received.
   * An opaque token to the client; a unique key to the database.
   */
  cursor?: string | null;
  /**
   * RESOLVED SINCE (2026-10-12): only conditions currently RESOLVED whose
   * `resolvedAtUtc` is at or after this instant. The window is computed by
   * the caller from the SERVER clock — a browser filtering on its own clock
   * (and on the last-seen time, not the resolution time) dropped conditions
   * resolved minutes ago that were last seen over a week before.
   */
  resolvedSince?: Date | null;
};

export type ListIncidentsPage = {
  incidents: prismaPkg.OperationalIncident[];
  /** Pass back verbatim for the next page. Null when the caller has seen all. */
  nextCursor: string | null;
  /**
   * PHASE 2.2 — did this read reach the end of the collection?
   *
   * `false` means MORE ROWS EXIST, and no caller may conclude anything from an
   * incident's absence in this page. Operations is a mutable collection; a
   * partial read of it is not evidence that anything was resolved.
   */
  complete: boolean;
};

/**
 * ONE PAGE of workspace incidents, ordered deterministically.
 *
 * PAGINATION (Phase 2.7). This used to be a bare `take` with no cursor: the
 * console asked for up to 500 rows and got the first 500 under a NON-UNIQUE
 * ordering, with no way to ask for the rest and no signal that a rest existed.
 * Two defects in one — a silent cap on a mutable operational collection, and
 * an unstable order (`status` + `lastSeenAtUtc` tie constantly; a fan-out
 * writes many incidents in the same millisecond), so even re-reading the same
 * page could return a different set.
 *
 * The ordering now ends in `id`, which makes it TOTAL, which is exactly the
 * precondition keyset pagination needs. `cursor` + `skip: 1` then walks the
 * collection without offsets, so rows inserted or resolved between pages
 * cannot cause a skip or a duplicate the way `OFFSET n` does.
 */
/**
 * Sort key to a TOTAL order.
 *
 * The default ("recent") keeps the ordering the console has always had: OPEN
 * before ACKNOWLEDGED before the closed states, then most-recently-seen. That
 * is the triage order, and it stays the default because the answer to "what
 * should I look at" should not depend on remembering to pick a sort.
 *
 * `severity: "desc"` relies on the enum being declared INFO, WARNING, HIGH,
 * CRITICAL in schema.prisma — Postgres orders an enum by declaration order, so
 * descending puts CRITICAL first. Reordering that enum would silently invert
 * this sort, which is why `incident-list-order.test.ts` asserts the resulting
 * sequence rather than the clause.
 */
function orderByFor(
  sort: IncidentSort | undefined,
): prismaPkg.Prisma.OperationalIncidentOrderByWithRelationInput[] {
  switch (sort) {
    case "severity":
      return [{ severity: "desc" }, { lastSeenAtUtc: "desc" }, { id: "desc" }];
    case "oldest":
      return [{ firstSeenAtUtc: "asc" }, { id: "asc" }];
    case "occurrences":
      return [{ occurrenceCount: "desc" }, { lastSeenAtUtc: "desc" }, { id: "desc" }];
    default:
      return [{ status: "asc" }, { lastSeenAtUtc: "desc" }, { id: "desc" }];
  }
}

/**
 * TRANSLATE AN SLA POSTURE INTO A DATABASE PREDICATE.
 *
 * The one place where the posture vocabulary becomes SQL. It must agree with
 * `projectIncidentSla` exactly — a filter that selected different rows from
 * the ones the badge marks would be the second SLA authority this closure
 * removed, just hidden in a WHERE clause. A conservation test drives both and
 * asserts they select the same set.
 *
 * BREACHED is deliberately `latched OR past due`, matching the projection:
 * once a promise is missed the condition stays in the breached set for the
 * rest of the cycle, so acknowledging it late does not quietly remove it from
 * the workspace's own report.
 */
function slaWhere(
  posture: string | null,
  now: Date,
): prismaPkg.Prisma.OperationalIncidentWhereInput {
  if (!posture) return {};

  // Only the LIVE cycle is considered. A SUPPRESSED condition still has one:
  // silencing a condition does not stop its clock, so it is still selectable
  // by a filter that asks about commitments — which is the point, because
  // otherwise the set an operator can see would be smaller than the set the
  // workspace is actually behind on.
  const live = { endedAtUtc: null } as const;

  if (posture === "BREACHED") {
    return {
      slaCycles: {
        some: {
          ...live,
          OR: [
            { acknowledgementBreached: true },
            { resolutionBreached: true },
            {
              acknowledgedAtUtc: null,
              acknowledgementDueAtUtc: { lt: now },
            },
            {
              acknowledgedAtUtc: { not: null },
              resolutionDueAtUtc: { lt: now },
            },
          ],
        },
      },
    };
  }

  if (posture === "AT_RISK") {
    // Inside the window and within the workspace's own warning lead time. The
    // lead time is a column on the cycle, so this cannot drift from the
    // promise that was actually recorded.
    return {
      slaCycles: {
        some: {
          ...live,
          acknowledgementBreached: false,
          resolutionBreached: false,
          acknowledgedAtUtc: null,
          acknowledgementDueAtUtc: { gte: now },
        },
      },
      // The lead-time comparison itself is not expressible in one Prisma
      // predicate, so the coarse set is narrowed by the projection in the
      // route. Deliberately a SUPERSET here: a filter that under-selected
      // would hide work.
    };
  }

  if (posture === "UNTRACKED_LEGACY") {
    return { slaCycles: { none: {} } };
  }

  return {};
}

export async function listIncidents(
  input: ListIncidentsInput,
  client: PrismaClient = defaultPrisma,
): Promise<ListIncidentsPage> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
  const owner = input.owner ?? { kind: "ANY" };
  // A blank or whitespace-only search is NO search. Treating it as a match on
  // the empty string would be harmless here and is exactly the kind of thing
  // that later becomes a filter nobody can clear.
  const q = input.q?.trim() ?? "";
  const rows = await client.operationalIncident.findMany({
    where: {
      // WORKSPACE-SCOPE CONVERGENCE — the canonical tenant predicate. It pins
      // `scope = WORKSPACE` as well as the workspace id, so a platform
      // incident and an unclassified orphan are both outside this list by
      // construction rather than by a filter somebody has to remember.
      ...workspaceIncidentWhereWith(input.teamId, input.incidentReach),
      ...slaWhere(input.sla ?? null, input.now ?? new Date()),
      ...(input.resolvedSince
        ? { status: prismaPkg.IncidentStatus.RESOLVED, resolvedAtUtc: { gte: input.resolvedSince } }
        : incidentStatusFilterWhere(input.status)),
      ...(input.severity ? { severity: input.severity as prismaPkg.IncidentSeverity } : {}),
      ...(input.category ? { category: input.category as prismaPkg.IncidentCategory } : {}),
      ...(owner.kind === "UNASSIGNED"
        ? { assignedOperatorUserId: null }
        : owner.kind === "USER"
          ? { assignedOperatorUserId: owner.userId }
          : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" as const } },
              { safeSummary: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    },
    orderBy: orderByFor(input.sort),
    // One extra row is the honest way to answer "is there more?" — a count
    // query would be a second read of a collection that can change between
    // the two.
    take: limit + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  const incidents = hasMore ? rows.slice(0, limit) : rows;
  return {
    incidents,
    nextCursor: hasMore ? (incidents[incidents.length - 1]?.id ?? null) : null,
    complete: !hasMore,
  };
}

export type IncidentProjection = {
  id: string;
  /**
   * ADM-010 (2026-08-27) — WHOSE CONDITION IS THIS?
   *
   * The projection carried lifecycle, severity, category, fingerprint,
   * timestamps, related record ids, runbook and assignment — everything except
   * the tenant. The platform-admin incident feed reads THIS function across all
   * tenants, so an operator looking at forty open incidents could not tell
   * whether they belonged to forty customers or to one. The security-event feed
   * on the very same page has always carried `teamId`; this was an asymmetry,
   * not a policy.
   *
   * Adding it is not a tenant-isolation widening: every tenant read is already
   * bounded by `workspaceIncidentWhere(teamId)` in its WHERE clause, so a
   * tenant can only ever receive rows whose `teamId` it already knows.
   *
   * NULL for `PLATFORM` and `LEGACY_UNSCOPED` conditions, which have no owning
   * workspace by definition — `scope` says which of the three this is.
   */
  teamId: string | null;
  scope: string;
  category: string;
  severity: string;
  status: string;
  title: string;
  safeSummary: string;
  /**
   * WHAT THE TITLE AND SUMMARY SAY, AS DATA — for clients to localize.
   *
   * `code` and `params` are what the writer rendered `title` / `safeSummary`
   * from (shared catalogue, packages/shared operations-condition-messages);
   * null on a row written before codes existed, which renders its stored text.
   * `titleSource` says whether `title` is the source's own label (localized by
   * `sourceId`) or the condition's own title (localized by `code`).
   */
  message: {
    code: string | null;
    params: Record<string, unknown> | null;
    titleSource: "SOURCE_LABEL" | "CONDITION";
  };
  /**
   * WHAT THE CONDITION IS ABOUT — resolved by the server, never inferred by a
   * client from a signal code. A record-backed subject is confirmed for this
   * workspace by `resolveConditionSubjectAvailability` on list and detail
   * reads; a deleted or missing one is UNAVAILABLE (truthful text, no link).
   */
  subject: ConditionSubject;
  /**
   * The raw codes and ids, for support only — the one place a signal code
   * reaches a reader, labelled as a technical reference.
   */
  /**
   * ONE SAFE REFERENCE for support (2026-10-14): `OPS-` + the first eight
   * characters of the condition id. Everyone who may read the condition gets
   * it; it identifies the condition to support without exposing anything else.
   */
  supportReference: string;
  /**
   * PLATFORM DIAGNOSTICS (2026-10-14) — signal code, source key, job, request
   * and trace ids, provider, fingerprint and runbook. Projected ONLY for the
   * PLATFORM audience (the platform-admin routes, behind requirePlatformAdmin).
   * A workspace reader — Owner and Admin included, on any plan — never
   * receives them: workspace authority is not platform-support authority.
   */
  technicalReferences?: ConditionTechnicalReference[];
  fingerprint?: string;
  occurrenceCount: number;
  firstSeenAtUtc: string;
  lastSeenAtUtc: string;
  /**
   * PRA-D-06 — the last time a recovery probe CONFIRMED the condition still
   * holds; null when no probe has confirmed it (or the reader predates the
   * column). Distinct from `lastSeenAtUtc`, the last recorded occurrence.
   */
  lastConfirmedAtUtc: string | null;
  requestId?: string | null;
  traceId?: string | null;
  relatedEvidenceId: string | null;
  relatedJobId?: string | null;
  relatedProvider?: string | null;
  runbookSlug?: string | null;
  acknowledgedByUserId: string | null;
  resolvedByUserId: string | null;
  /**
   * WHEN each lifecycle duty was discharged.
   *
   * Persisted since the lifecycle existed and never projected, so a surface
   * could say a condition was acknowledged and not when — which is the half
   * that makes "has anyone dealt with this?" answerable, and the half an SLA
   * posture is measured from. Null means the duty is still open.
   */
  acknowledgedAtUtc: string | null;
  resolvedAtUtc: string | null;
  /**
   * THE CONDITION'S OWN SOURCE, AND WHAT THAT SOURCE PERMITS.
   *
   * Projected SERVER-side so the browser renders a decision rather than making
   * one. Before this, three UI components each decided independently whether
   * to offer Resolve, from a capability alone — so a capability-holding
   * operator was offered the control on every condition in the queue,
   * including the ones the server would refuse.
   *
   * `manualResolution` is the PROJECTION question ("may a Resolve control be
   * offered?") and is deliberately not the same as the server's per-request
   * answer: a stale tab is not an authority, and every attempt is re-validated
   * against a live probe regardless of what was projected.
   */
  lifecycle: {
    sourceId: string;
    /** FINGERPRINT, CATEGORY_RESIDUAL or UNREGISTERED. */
    sourceMatch: string;
    resolutionAuthority: string;
    audience: string;
    cardinality: string;
    recoveryPolicy: string;
    /** True only for OPERATOR_DECISION. */
    manualResolution: boolean;
    /**
     * PV-OPS-001 (owner decision) — MAY AN OPERATOR RESOLVE THIS AT ALL?
     *
     * False exactly for NO_DIRECT_RESOLUTION: the source declares nobody may
     * close it by hand, and it closes when that source recovers. A SOURCE_TRUTH
     * condition is resolvable (the attempt is re-validated against a live
     * probe); an OPERATOR_DECISION condition is resolvable. The queue used to
     * offer Resolve on every open row and let the server refuse.
     */
    resolvableByOperator: boolean;
    /**
     * The refusal a Resolve on this condition meets when it is refused, from
     * the same contract the server decides with (manualResolutionErrorCode):
     *   NO_DIRECT_RESOLUTION                  -> CONDITION_NOT_DIRECTLY_RESOLVABLE (always)
     *   SOURCE_TRUTH                          -> CONDITION_STILL_ACTIVE (while its source reports it live)
     *   OPERATOR_DECISION + note required     -> RESOLUTION_NOTE_REQUIRED (without a conclusion)
     *   OPERATOR_DECISION                     -> null
     * A projection, not the verdict: the server re-decides every attempt.
     */
    refusalCode: string | null;
    /**
     * True when a Resolve on this source must carry a written conclusion.
     *
     * Projected so the browser can collect the note BEFORE posting rather
     * than discovering the requirement as a 409 — the server still enforces
     * it, because a form is a convenience and not an authority.
     */
    requiresResolutionNote: boolean;
    /** ACTIVE, NOT_YET_DISCOVERED or DISABLED. */
    discoveryState: string;
    /**
     * NONE, AGGREGATE_THRESHOLD or AGE_THRESHOLD.
     *
     * What the metric's number MEANS, projected so the browser can render an
     * age as a duration and a population as a count. Without it a telemetry
     * condition whose value is 902 minutes was rendered by the same code path
     * as a backlog of 902 records, and the surface said "902 affected
     * records" about a sampler that was fifteen hours late.
     */
    metricContract: string;
  };
  /**
   * THE CURRENT AGGREGATE VALUE, or null when this source carries none.
   *
   * A DIFFERENT QUANTITY from `occurrenceCount` and from a group's member
   * count, and the reason they are separate fields with separate names: 26
   * affected evidence records, 4 observations of the condition, and 1 incident
   * in the group are three true numbers about one row, and rendering any of
   * them as another is how a queue lies.
   */
  metric: ConditionMetricSnapshot | null;
  /**
   * CLOSURE PASS (2026-08-22) — the CURRENT owner, exposed so the console can
   * render it. It was persisted and never projected, which is why the
   * assignment feature was invisible: the capability existed, the write path
   * existed, and no surface could show who held anything.
   *
   * NULL means unassigned. A user who has since left the workspace still
   * appears here until somebody reassigns — the historical attribution in the
   * incident's event log is the record of what happened, and this column is
   * the record of what is true now.
   */
  assignedOperatorUserId: string | null;
  assignedAtUtc: string | null;
};

export function projectIncident(
  i: prismaPkg.OperationalIncident,
  /**
   * WHO is reading. PLATFORM (the admin routes) never sees a tenant's words —
   * record titles, notes — in the sentence or the subject, and never the
   * stored text a writer may have worded with them.
   */
  opts: { audience?: ConditionAudience } = {},
): IncidentProjection {
  const audience: ConditionAudience = opts.audience ?? "WORKSPACE";
  const { lifecycle, match } = resolveConditionSource({
    sourceId: i.sourceId,
    category: i.category,
    fingerprint: i.fingerprint,
  });
  const message = messageForAudience(conditionMessageFor(i), audience);
  const text = conditionTextFor(message);
  const titleSource = conditionTitleSource({ lifecycle, match, diagnostic: null });
  // A platform reader with no renderable message gets the source's label and
  // a withheld summary — never stored text that may name a record.
  const withheld = audience === "PLATFORM" && !text;
  const subject = conditionSubjectFor(i, lifecycle.sourceId, message);
  return {
    id: i.id,
    // ADM-010 — the tenant this condition belongs to. See the type comment.
    teamId: i.teamId ?? null,
    scope: String(i.scope),
    lifecycle: {
      sourceId: lifecycle.sourceId,
      sourceMatch: match,
      resolutionAuthority: lifecycle.resolutionAuthority,
      audience: lifecycle.audience,
      cardinality: lifecycle.cardinality,
      recoveryPolicy: lifecycle.recoveryPolicy,
      manualResolution: offersManualResolution(lifecycle),
      resolvableByOperator: lifecycle.resolutionAuthority !== "NO_DIRECT_RESOLUTION",
      refusalCode:
        lifecycle.resolutionAuthority === "NO_DIRECT_RESOLUTION"
          ? "CONDITION_NOT_DIRECTLY_RESOLVABLE"
          : lifecycle.resolutionAuthority === "SOURCE_TRUTH"
            ? "CONDITION_STILL_ACTIVE"
            : lifecycle.requiresResolutionNote
              ? "RESOLUTION_NOTE_REQUIRED"
              : null,
      /** True when this source's Resolve must carry a written conclusion. */
      requiresResolutionNote: lifecycle.requiresResolutionNote,
      discoveryState: lifecycle.discoveryState,
      metricContract: lifecycle.metricContract,
    },
    // A source that declares no metric never projects one, even if a row
    // somehow carries a snapshot: the contract decides what a row means, not
    // the presence of a column value.
    metric: sourceCarriesMetric(lifecycle)
      ? decodeConditionMetric(i.metricSnapshot)
      : null,
    category: i.category,
    severity: i.severity,
    status: i.status,
    // -------------------------------------------------------------------
    // THE LABEL IS THE SOURCE'S, NOT THE COLUMN'S.
    // -------------------------------------------------------------------
    // `title` was written once, when the condition opened, and several
    // writers put the value inside it — "Report backlog above threshold (26)",
    // "Queue telemetry sampler delayed (902m)". Nothing refreshed those
    // strings, so the numbers were true for one instant and then simply sat
    // there, and no reader could tell they were numbers at all.
    //
    // An AGGREGATE source renders its count-free label: one condition per
    // workspace, and its stored title is the one that froze a value. OPS-033 —
    // a PER_RECORD or EVENT condition renders its OWN stored title (it names the
    // record, rule or state its writer observed) without a trailing frozen
    // value, so 120 distinct conditions no longer read as one sentence (the
    // same holds for EVENT sources). A
    // condition no source claims keeps its stored title. The rows already in
    // production are repaired by this read: no migration, no stored rewrite.
    // THE CURRENT REVIEWED SENTENCE (2026-10-14). A row whose message is valid
    // — stored, or proven by its identity for a legacy bridge row — reads as
    // the catalogue's English now, not as whatever text was stored when it was
    // written (which could name an internal code). A SOURCE_LABEL title stays
    // the source's own label.
    title:
      titleSource === "CONDITION" && text
        ? text.title
        : withheld
          ? (conditionSourceLabel("en", lifecycle.sourceId) ?? conditionTitle({ lifecycle, match, diagnostic: null }, ""))
          : conditionTitle({ lifecycle, match, diagnostic: null }, i.title),
    safeSummary: text?.summary ?? (withheld ? PLATFORM_WITHHELD_SUMMARY : i.safeSummary),
    message: {
      code: message?.code ?? null,
      params: message?.params ?? null,
      titleSource,
    },
    subject: audience === "PLATFORM" ? { ...subject, name: null } : subject,
    supportReference: `OPS-${i.id.slice(0, 8).toUpperCase()}`,
    ...(audience === "PLATFORM"
      ? {
          technicalReferences: conditionTechnicalReferencesFor(i, lifecycle.sourceId, message),
          fingerprint: i.fingerprint,
          requestId: i.requestId,
          traceId: i.traceId,
          relatedJobId: i.relatedJobId,
          relatedProvider: i.relatedProvider,
          runbookSlug: i.runbookSlug,
        }
      : {}),
    occurrenceCount: i.occurrenceCount,
    firstSeenAtUtc: i.firstSeenAtUtc.toISOString(),
    lastSeenAtUtc: i.lastSeenAtUtc.toISOString(),
    lastConfirmedAtUtc: i.lastConfirmedAtUtc instanceof Date ? i.lastConfirmedAtUtc.toISOString() : null,
    relatedEvidenceId: i.relatedEvidenceId,
    acknowledgedByUserId: i.acknowledgedByUserId,
    resolvedByUserId: i.resolvedByUserId,
    acknowledgedAtUtc: i.acknowledgedAtUtc ? i.acknowledgedAtUtc.toISOString() : null,
    resolvedAtUtc: i.resolvedAtUtc ? i.resolvedAtUtc.toISOString() : null,
    assignedOperatorUserId: i.assignedOperatorUserId,
    assignedAtUtc: i.assignedAtUtc ? i.assignedAtUtc.toISOString() : null,
  };
}

// -----------------------------------------------------------------------------
// Incident detail — the bounded read behind the workbench inspector.
//
// `OperationalIncidentEvent` rows have been WRITTEN since Phase 21 by every
// path that opens, re-fires, acknowledges, resolves, suppresses or reassigns a
// condition, and until now nothing could READ them. The console could show
// that a condition existed and not what had happened to it, so "has anyone
// dealt with this?" — the question a shared operations surface exists to
// answer — was only answerable by asking a colleague.
//
// This is a PROJECTION of the existing authority, not a second one. It opens
// no lifecycle, writes nothing, and returns null rather than throwing so the
// route can answer a cross-workspace probe with the same 404 a genuinely
// absent id gets.
// -----------------------------------------------------------------------------

/** One entry in an incident's history. Bounded, operator-safe strings only. */
export type IncidentTimelineEntry = {
  id: string;
  eventType: string;
  /** Null when the stored text was the bridge's old machine summary (see presentTimelineMessage). */
  safeMessage: string | null;
  occurredAtUtc: string;
};

export type IncidentDetail = IncidentProjection & {
  timeline: IncidentTimelineEntry[];
  /**
   * False when the incident has more history than this read returned.
   *
   * The inspector says so rather than letting a truncated list read as the
   * whole story — the same honesty contract the list and the summary carry,
   * for the same reason: an operator deciding whether a condition was already
   * handled must be able to tell "nothing happened" from "I was shown part".
   */
  timelineComplete: boolean;
  /**
   * 2026-12-01 — a `review.escalation` condition names the review
   * escalation(s) it stands for, each with ITS OWN status, so Operations and
   * Monitoring never show two statuses for one thing without saying why.
   * Empty for every other source.
   */
  reviewEscalations: Array<{ id: string; status: string; workflowId: string }>;
};

/** A generous bound on one inspector read. Reaching it is reported. */
const TIMELINE_BOUND = 50;

export async function getIncidentDetail(
  input: { incidentId: string; teamId: string; viewerUserId?: string | null },
  client: PrismaClient = defaultPrisma,
): Promise<IncidentDetail | null> {
  // TENANT SCOPE IS THE WHERE CLAUSE, not a post-read comparison. A row that
  // belongs to another workspace is not found here at all, so there is no
  // branch that could be reordered into leaking its existence.
  const incident = await client.operationalIncident.findFirst({
    where: { id: input.incidentId, ...workspaceIncidentWhere(input.teamId) },
  });
  if (!incident) return null;

  const events = await client.operationalIncidentEvent.findMany({
    where: { incidentId: incident.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: TIMELINE_BOUND + 1,
    select: {
      id: true,
      eventType: true,
      safeMessage: true,
      createdAt: true,
    },
  });
  const timelineComplete = events.length <= TIMELINE_BOUND;
  const bounded = timelineComplete ? events : events.slice(0, TIMELINE_BOUND);

  const projected = projectIncident(incident);
  await resolveConditionSubjectAvailability(
    [{ teamId: incident.teamId, relatedEvidenceId: incident.relatedEvidenceId, subject: projected.subject }],
    client,
  );
  return {
    ...projected,
    // `metadataJson` is deliberately NOT projected. It is sanitised at write
    // time, but "sanitised" is a property somebody has to keep true on every
    // future writer, and `safeMessage` is the bounded field that was designed
    // to be read by a person. Shipping the blob would make every new emitter a
    // potential provider-error leak into the browser.
    timeline: bounded.map((e) => ({
      id: e.id,
      eventType: e.eventType,
      safeMessage: presentTimelineMessageForAudience(e.eventType, e.safeMessage, "WORKSPACE"),
      occurredAtUtc: e.createdAt.toISOString(),
    })),
    timelineComplete,
    reviewEscalations:
      projected.lifecycle.sourceId === "review.escalation"
        ? await reviewEscalationsForIncident(incident, input.viewerUserId ?? null, client)
        : [],
  };
}

// -----------------------------------------------------------------------------
// Gauges
// -----------------------------------------------------------------------------

/**
 * CAP-6 (2026-11-08) — the three platform-wide gauges are recounted at most once
 * per window per process, not after every write.
 *
 * Each recount is three COUNTs over the whole incident table. Run after every
 * incident write, they were 26,898 of one sweep tick's 221,217 statements and
 * 13.1 of its 20.4 database seconds on the 23,428-workspace capacity fixture,
 * to set three process metrics. A write inside the window schedules one
 * trailing recount at its end, so the last write is always reflected and a
 * gauge is never more than one window behind.
 */
export const INCIDENT_GAUGE_REFRESH_WINDOW_MS = 15_000;
let lastGaugeRefreshAtMs = 0;
let trailingGaugeRefresh: ReturnType<typeof setTimeout> | null = null;

async function refreshIncidentGaugesThrottled(client: PrismaClient): Promise<void> {
  const now = Date.now();
  const sinceLast = now - lastGaugeRefreshAtMs;
  if (sinceLast >= INCIDENT_GAUGE_REFRESH_WINDOW_MS) {
    lastGaugeRefreshAtMs = now;
    await refreshIncidentGauges(client).catch(() => null);
    return;
  }
  if (trailingGaugeRefresh) return;
  trailingGaugeRefresh = setTimeout(() => {
    trailingGaugeRefresh = null;
    lastGaugeRefreshAtMs = Date.now();
    void refreshIncidentGauges(client).catch(() => null);
  }, INCIDENT_GAUGE_REFRESH_WINDOW_MS - sinceLast);
  (trailingGaugeRefresh as { unref?: () => void }).unref?.();
}

async function refreshIncidentGauges(client: PrismaClient): Promise<void> {
  const [open, openHigh, openCritical] = await Promise.all([
    client.operationalIncident.count({
      where: {
        status: {
          in: [prismaPkg.IncidentStatus.OPEN, prismaPkg.IncidentStatus.ACKNOWLEDGED],
        },
      },
    }),
    client.operationalIncident.count({
      where: {
        status: prismaPkg.IncidentStatus.OPEN,
        severity: prismaPkg.IncidentSeverity.HIGH,
      },
    }),
    client.operationalIncident.count({
      where: {
        status: prismaPkg.IncidentStatus.OPEN,
        severity: prismaPkg.IncidentSeverity.CRITICAL,
      },
    }),
  ]);
  setGauge("operational_incidents_open", open);
  setGauge("operational_incidents_open_high", openHigh);
  setGauge("operational_incidents_open_critical", openCritical);
}
