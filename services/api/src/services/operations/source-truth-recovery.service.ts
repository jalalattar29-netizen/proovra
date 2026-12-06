/**
 * AUTO-RESOLVE FROM SOURCE TRUTH — the one sweep for probe-recovered sources.
 *
 * ---------------------------------------------------------------------------
 * THE GAP THIS FILLS
 * ---------------------------------------------------------------------------
 * A source declared `SOURCE_TRUTH` promises two things: nobody may close its
 * conditions by hand, and the condition closes ITSELF when the source recovers.
 * The first half is enforced at the resolve path. The second half was, until
 * now, implemented once per source: the evidence-integrity service has its own
 * sweep, and the aggregate sources close through re-observation in discovery.
 *
 * Two sources have neither. `storage.immutable_drift` is written by a Worker
 * reconciler that opens conditions and never closed them, and
 * `search.indexing_failure` is new. Without a sweep, promising automatic
 * recovery while offering no Resolve control would produce the worst possible
 * combination — a permanently unclosable row — which is precisely the failure
 * mode the fail-closed rule is accused of and must not actually cause.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT IS, AND WHAT IT REFUSES TO BE
 * ---------------------------------------------------------------------------
 * It resolves ONLY on positive proof. The probe must say RECOVERED. UNKNOWN
 * leaves the condition exactly as it was, because "we could not check" is not
 * "it is fine" — and that is the whole reason this is a sweep over probes
 * rather than a sweep over absence-from-a-scan.
 *
 * It writes nothing but `OperationalIncident` and its own event and SLA
 * satellites. No evidence row, no proof, no hash, no custody entry, no storage
 * object. The probes it calls are reads.
 *
 * The transition itself is delegated to the SHARED authority
 * (`decideObservationTransition`), so a suppressed-but-recovered condition and
 * an acknowledged-but-recovered one are decided by the same rule the Worker
 * and the API already share, rather than by a third opinion written here.
 */

import * as prismaPkg from "@prisma/client";
import {
  decideObservationTransition,
  lifecycleForSourceId,
  OPERATIONS_SOURCE_LIFECYCLES,
  type IncidentTransitionStatus,
} from "@proovra/shared-runtime";

import { prisma as defaultPrisma } from "../../db.js";
import {
  legacyUnscopedIncidentWhere,
  resolveIncidentSourceWorkspace,
  workspaceIncidentWhereWith,
} from "../observability/incident-scope.js";

import {
  buildProbeContext,
  probeSource,
  prefetchProbeSubjects,
  resolveProbeWorkspaceScope,
  type ProbePrefetch,
  type ProbeWorkspaceScope,
} from "./operations-source-probes.js";

type PrismaClient = prismaPkg.PrismaClient;

/**
 * A generous ceiling on one sweep.
 *
 * Bounded because an unbounded probe-per-row sweep over an Enterprise
 * workspace is a load generator, and because a sweep that cannot finish is
 * worse than one that finishes a page at a time: rows not reached this run are
 * reached on the next, oldest first, and nothing is lost.
 */
const SWEEP_LIMIT = 200;

/**
 * The most conditions ONE sweep of one source examines, across keyset pages
 * of SWEEP_LIMIT. Reaching it marks the sweep truncated, and the next sweep
 * continues from where this one stopped (CONTINUATION below) rather than
 * starting again at the oldest row — which is how a workspace with more than
 * 200 open conditions of one source used to starve every newer one forever.
 */
const SWEEP_BUDGET = 1000;

/**
 * Where the next sweep of (scope, source) resumes. Process-local by design:
 * losing it on a restart costs one pass starting from the oldest row again,
 * never a skipped condition, because every pass walks forward in a total order
 * and wraps to the start when it reaches the end.
 */
const CONTINUATION = new Map<string, { firstSeenAtUtc: Date; id: string }>();

type SweepRow = {
  id: string;
  status: prismaPkg.IncidentStatus;
  fingerprint: string;
  firstSeenAtUtc: Date;
};

/**
 * Walk the selected open conditions in keyset pages, oldest first, from the
 * stored continuation, wrapping once to the start. Returns every row visited
 * (bounded by SWEEP_BUDGET) and whether the walk stopped short of a full cycle.
 */
async function walkOpenConditions<R extends SweepRow>(
  key: string,
  readPage: (after: { firstSeenAtUtc: Date; id: string } | null, take: number) => Promise<R[]>,
  visit: (rows: R[]) => Promise<void>,
): Promise<{ examined: number; truncated: boolean }> {
  const start = CONTINUATION.get(key) ?? null;
  let after = start;
  let wrapped = start === null;
  let examined = 0;
  for (;;) {
    const remaining = SWEEP_BUDGET - examined;
    if (remaining <= 0) {
      if (after) CONTINUATION.set(key, after);
      return { examined, truncated: true };
    }
    const take = Math.min(SWEEP_LIMIT, remaining);
    let page = await readPage(after, take);
    if (wrapped && start) {
      // Second lap: stop at the row the first lap began from.
      page = page.filter(
        (r) =>
          r.firstSeenAtUtc < start.firstSeenAtUtc ||
          (r.firstSeenAtUtc.getTime() === start.firstSeenAtUtc.getTime() && r.id < start.id),
      );
    }
    if (page.length > 0) {
      await visit(page);
      examined += page.length;
      const last = page[page.length - 1]!;
      after = { firstSeenAtUtc: last.firstSeenAtUtc, id: last.id };
    }
    if (page.length < take) {
      if (wrapped) {
        CONTINUATION.delete(key);
        return { examined, truncated: false };
      }
      wrapped = true;
      after = null;
    }
  }
}

function afterClause(after: { firstSeenAtUtc: Date; id: string } | null) {
  return after
    ? {
        OR: [
          { firstSeenAtUtc: { gt: after.firstSeenAtUtc } },
          { firstSeenAtUtc: after.firstSeenAtUtc, id: { gt: after.id } },
        ],
      }
    : {};
}

export type SourceTruthRecoverySweep = {
  /** How many conditions were examined. */
  readonly examined: number;
  /** How many the source proved recovered, and which therefore resolved. */
  readonly resolved: number;
  /** True when the bound was reached, so this pass did not see everything. */
  readonly truncated: boolean;
};

/**
 * OPS-018 — every PER_RECORD source that PROMISES probe recovery.
 *
 * Derived from the lifecycle registry, never listed by hand: a source is in
 * this set because its contract says SOURCE_TRUTH + PROBE_AUTO_RESOLVE with a
 * probe, and the workspace sweep runs exactly this set. Platform-internal
 * sources are excluded (their rows carry no workspace and their own writer
 * closes them); aggregates are excluded (the aggregate loop closes them).
 */
export function probeRecoverablePerRecordSourceIds(): string[] {
  return OPERATIONS_SOURCE_LIFECYCLES.filter(
    (s) =>
      s.cardinality === "PER_RECORD" &&
      s.resolutionAuthority === "SOURCE_TRUTH" &&
      s.recoveryPolicy === "PROBE_AUTO_RESOLVE" &&
      s.activityProbeKey !== "NONE" &&
      s.audience !== "PLATFORM_INTERNAL",
  ).map((s) => s.sourceId);
}

/**
 * Sweep the OPEN, ACKNOWLEDGED and SUPPRESSED conditions of one source.
 *
 * SUPPRESSED is included deliberately. Domain truth outranks a suppression:
 * a silenced condition whose source has genuinely recovered IS over, and
 * leaving it silenced-but-live would make the next real recurrence read as a
 * continuation of something that ended.
 */
export async function sweepSourceTruthRecoveries(
  input: {
    teamId: string;
    sourceId: string;
    now?: Date;
    limit?: number;
  },
  client: PrismaClient = defaultPrisma,
): Promise<SourceTruthRecoverySweep> {
  const lifecycle = lifecycleForSourceId(input.sourceId);
  // A sweep for a source that does not promise probe recovery would be a
  // second, undeclared recovery policy. Refused by returning nothing rather
  // than by throwing: the caller is discovery, and a misconfiguration here
  // must not take a whole workspace's sweep down.
  if (
    !lifecycle ||
    lifecycle.resolutionAuthority !== "SOURCE_TRUTH" ||
    lifecycle.recoveryPolicy !== "PROBE_AUTO_RESOLVE" ||
    lifecycle.activityProbeKey === "NONE"
  ) {
    return { examined: 0, resolved: 0, truncated: false };
  }

  const now = input.now ?? new Date();
  let resolved = 0;
  const walked = await walkOpenConditions(
    `ws:${input.teamId}:${input.sourceId}`,
    (after, take) =>
      client.operationalIncident.findMany({
    where: workspaceIncidentWhereWith(input.teamId, afterClause(after), {
      // DECLARED ID OR LEGACY SHAPE.
      //
      // A row written before `source_id` existed carries NULL there, and the
      // migration's backfill claims it by fingerprint prefix. Matching on the
      // id alone would make this sweep silently skip exactly the rows that
      // have been open longest — on a database where the backfill has not run
      // yet, that is every one of them.
      OR: [
        { sourceId: input.sourceId },
        ...lifecycle.legacyFingerprints
          .filter((f) => f.kind === "PREFIX")
          .map((f) => ({
            sourceId: null,
            fingerprint: { startsWith: `${(f as { prefix: string }).prefix}:` },
          })),
      ],
      status: {
        in: [
          prismaPkg.IncidentStatus.OPEN,
          prismaPkg.IncidentStatus.ACKNOWLEDGED,
          prismaPkg.IncidentStatus.SUPPRESSED,
        ],
      },
    }),
    select: { id: true, status: true, fingerprint: true, firstSeenAtUtc: true },
    // Oldest first, in a TOTAL order the continuation can resume from.
    orderBy: [{ firstSeenAtUtc: "asc" }, { id: "asc" }],
    take,
  }),
    async (rows) => {
      resolved += await closeRecoveredConditions(rows, {
        lifecycle,
        sourceId: input.sourceId,
        now,
        client,
        workspaceFor: async () => input.teamId,
      });
    },
  );
  return { examined: walked.examined, resolved, truncated: walked.truncated };
}

/**
 * THE SAME SWEEP FOR RECORD CONDITIONS WITH NO WORKSPACE ROW (2026-09-29).
 *
 * A report/package failure for a Personal record stored with team_id NULL is
 * written LEGACY_UNSCOPED with team_id NULL. The workspace sweep above can
 * never select it, so it stayed open forever even after its exact component
 * was repaired. This reads each such condition in its RECORD's workspace
 * (`resolveIncidentSourceWorkspace`) and closes it through the same verified
 * transition. Rows are selected by scope + source, never by any tenant's id;
 * nothing is written to team_id.
 */
export async function sweepUnscopedSourceTruthRecoveries(
  input: { sourceId: string; now?: Date; limit?: number },
  client: PrismaClient = defaultPrisma,
): Promise<SourceTruthRecoverySweep> {
  const lifecycle = lifecycleForSourceId(input.sourceId);
  if (
    !lifecycle ||
    lifecycle.resolutionAuthority !== "SOURCE_TRUTH" ||
    lifecycle.recoveryPolicy !== "PROBE_AUTO_RESOLVE" ||
    lifecycle.activityProbeKey === "NONE"
  ) {
    return { examined: 0, resolved: 0, truncated: false };
  }
  const now = input.now ?? new Date();
  let resolved = 0;
  const walked = await walkOpenConditions(
    `unscoped:${input.sourceId}`,
    (after, take) =>
      client.operationalIncident.findMany({
    where: {
      ...afterClause(after),
      ...legacyUnscopedIncidentWhere(),
      teamId: null,
      relatedEvidenceId: { not: null },
      sourceId: input.sourceId,
      status: {
        in: [
          prismaPkg.IncidentStatus.OPEN,
          prismaPkg.IncidentStatus.ACKNOWLEDGED,
          prismaPkg.IncidentStatus.SUPPRESSED,
        ],
      },
    },
    select: { id: true, status: true, fingerprint: true, teamId: true, scope: true, relatedEvidenceId: true, firstSeenAtUtc: true },
    orderBy: [{ firstSeenAtUtc: "asc" }, { id: "asc" }],
    take,
  }),
    async (rows) => {
      resolved += await closeRecoveredConditions(rows, {
        lifecycle,
        sourceId: input.sourceId,
        now,
        client,
        workspaceFor: (row) => resolveIncidentSourceWorkspace(row, client),
      });
    },
  );
  return { examined: walked.examined, resolved, truncated: walked.truncated };
}

type RecoveryRow = { id: string; status: prismaPkg.IncidentStatus; fingerprint: string };


/**
 * Probe each condition in its workspace and close the ones its source proves
 * recovered — compare-and-set, with a domain-truth event and the SLA cycle
 * closed. Shared by the workspace sweep and the unscoped-record sweep so there
 * is one close path.
 */
export async function closeRecoveredConditions<R extends RecoveryRow>(
  rows: readonly R[],
  args: {
    lifecycle: NonNullable<ReturnType<typeof lifecycleForSourceId>>;
    sourceId: string;
    now: Date;
    client: PrismaClient;
    workspaceFor: (row: R) => Promise<string | null>;
  },
): Promise<number> {
  let resolved = 0;
  // CAP-6 — one scope per workspace for this pass. The rows of a workspace
  // sweep all share one workspace, and the scope (evidence population and
  // output entitlement) depends on the workspace alone; resolving it per row
  // was a dozen statements for every open condition. A failed resolution is
  // not cached, so the next row retries it exactly as before.
  const scopes = new Map<string, Promise<ProbeWorkspaceScope>>();
  const scopeFor = (teamId: string) => {
    let pending = scopes.get(teamId);
    if (!pending) {
      pending = resolveProbeWorkspaceScope(teamId, args.client);
      pending.catch(() => scopes.delete(teamId));
      scopes.set(teamId, pending);
    }
    return pending;
  };
  // CAP-6 — the per-record subjects of one workspace's rows, read once per
  // workspace for this pass (only integrity probes prefetch; others read as
  // before). A failed prefetch is empty and each probe reads its own row.
  const teamOf = new Map<R, string | null>();
  for (const row of rows) teamOf.set(row, await args.workspaceFor(row));
  const prefetches = new Map<string, Promise<ProbePrefetch>>();
  const prefetchFor = (teamId: string) => {
    let pending = prefetches.get(teamId);
    if (!pending) {
      pending = scopeFor(teamId)
        .then((scope) =>
          prefetchProbeSubjects({
            probeKey: args.lifecycle.activityProbeKey,
            fingerprints: rows.filter((r) => teamOf.get(r) === teamId).map((r) => r.fingerprint),
            scope,
            client: args.client,
          }),
        )
        .catch((): ProbePrefetch => ({}));
      prefetches.set(teamId, pending);
    }
    return pending;
  };
  for (const row of rows) {
    const teamId = teamOf.get(row) ?? null;
    // No workspace to read the source in: it stays open and visible.
    if (!teamId) continue;
    const ctx = await buildProbeContext({
      teamId,
      fingerprint: row.fingerprint,
      client: args.client,
      now: args.now,
      scope: await scopeFor(teamId),
      prefetch: await prefetchFor(teamId),
    });
    const observation = await probeSource(args.lifecycle.activityProbeKey, ctx);
    // PRA-D-06 — A CONFIRMATION IS RECORDED, AND ONLY A CONFIRMATION.
    //
    // The probe read the subject and found the condition still holding. That
    // is the fact "Current" rests on for a record-probed condition, and it was
    // recorded nowhere: the list showed "Current" beside a last-seen date months
    // old. It is written to its own column, never to `lastSeenAtUtc` (the last
    // OCCURRENCE the producer recorded — the notification feed, the dead-letter
    // correlation and the list order read it as that). UNKNOWN (could not
    // check), NOT_APPLICABLE (no subject, or a different condition describes
    // it) and RECOVERED are not confirmations and write nothing here.
    // Compare-and-set on the status read, so a row closed in between is left
    // alone. No event is written: a confirmation is a reading, not a change.
    if (observation.activity === "ACTIVE") {
      await recordProbeConfirmation(args.client, row, args.now);
      continue;
    }
    // ONLY a proven recovery closes anything. ACTIVE leaves it open,
    // UNKNOWN leaves it open, and NOT_APPLICABLE leaves it open too — a
    // subject that vanished is what the source's `notApplicableDisposition`
    // governs at the RESOLVE path, where a person is asking; it is not a
    // licence for a background sweep to close rows nobody looked at.
    if (observation.activity !== "RECOVERED") continue;

    const decision = decideObservationTransition({
      currentStatus: row.status as IncidentTransitionStatus,
      observation: "SOURCE_RECOVERED",
    });
    if (decision !== "AUTO_RESOLVE_SOURCE_RECOVERY") continue;

    // Compare-and-set on the status this sweep read: a reopen or a manual
    // transition that landed between the probe and this write wins.
    const closed = await args.client.operationalIncident.updateMany({
      where: { id: row.id, status: row.status },
      data: {
        status: prismaPkg.IncidentStatus.RESOLVED,
        resolvedAtUtc: args.now,
        // No human resolver is invented for a domain-truth resolution, and
        // `acknowledgedAtUtc` / `acknowledgedByUserId` are left alone: who
        // took this on is part of what happened to it.
        resolvedByUserId: null,
        resolutionNote: `Resolved from source truth: ${args.lifecycle.displayLabel} is no longer reported by its source.`,
      },
    });
    if (closed.count === 0) continue;
    await args.client.operationalIncidentEvent
      .create({
        data: {
          incidentId: row.id,
          eventType: "resolved_by_domain_truth",
          safeMessage:
            "The condition's own source now reports recovery. Resolved from positive domain evidence, not from absence in a scan.",
          metadataJson: {
            sourceId: args.sourceId,
            previousStatus: row.status,
          } as prismaPkg.Prisma.InputJsonValue,
        },
      })
      .catch(() => null);

    await import("./incident-sla-cycle.service.js")
      .then((cycles) =>
        cycles.closeSlaCycle({ incidentId: row.id, reason: "RESOLVED" }, args.client),
      )
      .catch(() => null);

    resolved += 1;
  }

  return resolved;
}

/**
 * PRA-D-06 — stamp "a probe confirmed this still holds, now". Never throws: a
 * failed stamp leaves the previous confirmation in place (older, never newer)
 * and must not stop the sweep from closing the rows that did recover.
 */
export async function recordProbeConfirmation(
  client: PrismaClient,
  row: { id: string; status: prismaPkg.IncidentStatus },
  now: Date,
): Promise<boolean> {
  try {
    const stamped = await client.operationalIncident.updateMany({
      where: { id: row.id, status: row.status },
      data: { lastConfirmedAtUtc: now },
    });
    return stamped.count === 1;
  } catch {
    return false;
  }
}
