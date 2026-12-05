/**
 * WHAT IS RUNNING (OPS-015, OPS-010). The images carry their commit in
 * APP_RELEASE_SHA, and each worker renews a lease stating the same value. Nothing
 * reported them together, so version alignment could not be established at all.
 *
 * The web build is not here: it deploys through Vercel, and this process has no
 * authoritative view of it. Its commit is at the web's /api/health, and
 * scripts/deploy-prod-pull.sh records all three on every deploy.
 */
import type { PrismaClient } from "@prisma/client";
import { PRESENTATION_CONTRACT_VERSION, type HealthSemantic } from "@proovra/shared";

import {
  resolveStaleAfterSeconds,
  type WorkerInstanceLiveness,
} from "./worker-liveness.service.js";

export type ReleaseIdentity = {
  api: { revision: string | null; contract: number };
  workers: Array<{ workerId: string; revision: string | null; lastSeenAtUtc: string }>;
  /** False when a live worker runs another build, or a build cannot be stated. */
  aligned: boolean;
};

export async function readReleaseIdentity(client: PrismaClient): Promise<ReleaseIdentity> {
  const revision = (process.env.APP_RELEASE_SHA ?? "").trim() || null;
  // OA-44 — ONE freshness rule for "live". This read used its own five-minute
  // window while the fleet verdict used the heartbeat rule (three missed
  // cycles), so a worker could be "live" for the release record and "stale"
  // for the health row at the same instant. Both now use the heartbeat rule:
  // a LIVE lease renewed inside the stale threshold.
  const leases = await client.workerLease.findMany({
    where: {
      state: "LIVE",
      stoppedAtUtc: null,
      lastSeenAtUtc: { gte: new Date(Date.now() - resolveStaleAfterSeconds() * 1000) },
    },
    select: { workerId: true, buildRevision: true, lastSeenAtUtc: true },
    orderBy: { lastSeenAtUtc: "desc" },
    take: 50,
  });
  const workers = leases.map((l) => ({
    workerId: l.workerId,
    revision: l.buildRevision,
    lastSeenAtUtc: l.lastSeenAtUtc.toISOString(),
  }));
  return {
    api: { revision, contract: PRESENTATION_CONTRACT_VERSION },
    workers,
    aligned: revision !== null && workers.length > 0 && workers.every((w) => w.revision === revision),
  };
}

// ---------------------------------------------------------------------------
// OA-36 / OA-44 — THE RELEASE VIEW System health renders.
//
// The health row "Background workers" listed the build of EVERY lease ever
// written — thirty-seven identifiers in production, most of them from workers
// that stopped months ago — and concluded "the fleet is not on one revision"
// about a fleet of one live worker on the API's own build. The lease table is
// a history as well as a current state; only the rows inside the freshness
// window are the fleet.
//
// This view separates three things and never mixes them:
//   live      LIVE leases renewed inside the freshness window. THE fleet.
//   stale     LIVE leases outside it with no stop marker (crashed or hung).
//   stopped   leases that recorded a clean drain or stop. History.
// A live worker that reported no build is counted as "build not reported",
// not folded into a revision list as the word "unknown".
//
// The web build is NOT observed by this process. What the API can state is the
// EXPECTED web revision — the web is released from the same commit as the API
// by the release pipeline — and it says so. The console reads the web's own
// /api/health for the observed value and labels the two differently.
// ---------------------------------------------------------------------------

export type ReleaseWorkerRef = {
  workerId: string;
  revision: string | null;
  lastSeenAtUtc: string;
};

export type ReleaseAlignmentState = "aligned" | "mismatch" | "not_known";

export type ReleaseView = {
  evaluatedAtUtc: string;
  api: {
    revision: string | null;
    /** Where the value comes from. Never a secret. */
    source: string;
    observedAtUtc: string;
  };
  workers: {
    source: string;
    /** A lease renewed within this many seconds is live. */
    freshnessWindowSeconds: number;
    /** `false` when the lease store could not be read: the lists are then empty and mean nothing. */
    measured: boolean;
    live: ReleaseWorkerRef[];
    /** Distinct builds the live workers reported. */
    liveRevisions: string[];
    /** Live workers that reported no build. */
    liveBuildNotReported: number;
    /** Shown, capped; `staleCount` is the real number. */
    stale: ReleaseWorkerRef[];
    staleCount: number;
    stoppedCount: number;
    /** Distinct builds among workers that are NOT live. History, not the fleet. */
    historicalRevisionCount: number;
  };
  web: {
    /** The revision the release pipeline deploys the web from. A target. */
    expectedRevision: string | null;
    expectedSource: string;
    /** Always false: this process has no view of the web deployment. */
    observedByApi: false;
    howToObserve: string;
  };
  /** API vs live workers. The web is compared by the console, which can observe it. */
  alignment: {
    state: ReleaseAlignmentState;
    health: HealthSemantic;
    reason: string;
  };
};

const STALE_LIST_CAP = 20;

/**
 * ONE mismatch rule, used by the release block and by the workers row:
 *   aligned    the API states its build and every live worker reports the same.
 *   mismatch   a live worker reports a different build → `degraded`.
 *   not_known  the API's build is not stated, there is no live worker, or a
 *              live worker did not report a build → `not_measured`. Never green.
 */
export function classifyReleaseAlignment(
  apiRevision: string | null,
  live: ReadonlyArray<{ revision: string | null }>,
): ReleaseView["alignment"] {
  const differing = live.filter((w) => w.revision !== null && apiRevision !== null && w.revision !== apiRevision);
  const distinctLive = new Set(live.map((w) => w.revision).filter((r): r is string => r !== null));
  if (differing.length > 0 || distinctLive.size > 1) {
    return {
      state: "mismatch",
      health: "degraded",
      reason:
        distinctLive.size > 1
          ? `The live workers report ${distinctLive.size} different builds, so the live fleet is not on one revision.`
          : `${differing.length} live worker${differing.length === 1 ? " reports" : "s report"} a build other than the API's.`,
    };
  }
  if (apiRevision === null) {
    return {
      state: "not_known",
      health: "not_measured",
      reason: "This API process does not state its build (APP_RELEASE_SHA is not set), so alignment cannot be established.",
    };
  }
  if (live.length === 0) {
    return {
      state: "not_known",
      health: "not_measured",
      reason: "No worker is live inside the freshness window, so there is no worker build to compare with the API's.",
    };
  }
  const notReported = live.filter((w) => w.revision === null).length;
  if (notReported > 0) {
    return {
      state: "not_known",
      health: "not_measured",
      reason: `${notReported} live worker${notReported === 1 ? "" : "s"} did not report a build, so alignment cannot be established for ${notReported === 1 ? "it" : "them"}.`,
    };
  }
  return {
    state: "aligned",
    health: "healthy",
    reason: `The API and ${live.length === 1 ? "the live worker" : `all ${live.length} live workers`} run the same build.`,
  };
}

export function buildReleaseView(input: {
  apiRevision: string | null;
  /** The fleet's instances from the ONE liveness authority. `null` = unreadable. */
  instances: ReadonlyArray<WorkerInstanceLiveness> | null;
  freshnessWindowSeconds: number;
  evaluatedAtUtc: string;
}): ReleaseView {
  const all = input.instances ?? [];
  const ref = (i: WorkerInstanceLiveness): ReleaseWorkerRef => ({
    workerId: i.workerId,
    revision: i.buildRevision,
    lastSeenAtUtc: i.heartbeatAtUtc,
  });
  const live = all.filter((i) => i.live).map(ref);
  const staleAll = all.filter((i) => i.leaseState === "LIVE" && !i.live && i.stoppedAtUtc === null);
  const stopped = all.filter((i) => i.leaseState === "STOPPED" || i.leaseState === "DRAINING");
  const notLive = all.filter((i) => !i.live);
  const alignment: ReleaseView["alignment"] =
    input.instances === null
      ? {
          state: "not_known",
          health: "unavailable",
          reason: "The worker lease store could not be read, so the live worker builds are not known.",
        }
      : classifyReleaseAlignment(input.apiRevision, live);
  return {
    evaluatedAtUtc: input.evaluatedAtUtc,
    api: {
      revision: input.apiRevision,
      source: "The build identity of the API process that answered this request (APP_RELEASE_SHA).",
      observedAtUtc: input.evaluatedAtUtc,
    },
    workers: {
      source: "Worker leases: each worker states its build when it renews its lease.",
      freshnessWindowSeconds: input.freshnessWindowSeconds,
      measured: input.instances !== null,
      live,
      liveRevisions: [...new Set(live.map((w) => w.revision).filter((r): r is string => r !== null))],
      liveBuildNotReported: live.filter((w) => w.revision === null).length,
      stale: staleAll.slice(0, STALE_LIST_CAP).map(ref),
      staleCount: staleAll.length,
      stoppedCount: stopped.length,
      historicalRevisionCount: new Set(notLive.map((i) => i.buildRevision ?? "(not reported)")).size,
    },
    web: {
      expectedRevision: input.apiRevision,
      expectedSource:
        "Expected target: the release pipeline deploys the web from the same commit as the API. This is not an observation of the web deployment.",
      observedByApi: false,
      howToObserve:
        "The web deployment states its own build at /api/health. The console reads it from the browser and shows it as observed, with the time it was read.",
    },
    alignment,
  };
}

/** The API process's own build, or null when it is not stated. */
export function apiReleaseRevision(): string | null {
  return (process.env.APP_RELEASE_SHA ?? "").trim() || null;
}
