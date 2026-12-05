/**
 * OA-12 — EVERY DEPENDENCY PROBE BEHIND AN OWNER PAGE HAS A DEADLINE.
 *
 * `somethingAsync().catch(() => null)` isolates a probe that THROWS. It does
 * nothing for a probe that never settles, and "never settles" is what a hung
 * dependency looks like: a Redis that accepted the socket and stopped replying,
 * a KMS call with no response. `GET /v1/admin/overview` and
 * `GET /v1/admin/platform-health` awaited such probes with no bound, so a
 * paused Redis left both pages loading until the browser gave up.
 *
 * A probe run through `boundedProbe` always answers within its deadline, and
 * says WHICH of three things happened — because "did not answer in time",
 * "failed" and "answered" lead an operator to different places, and none of
 * the first two is ever a healthy reading or a zero.
 *
 * The underlying work cannot be cancelled from here. It is left to finish or
 * fail on its own; its late rejection is swallowed so it cannot become an
 * unhandled rejection. The probes themselves are responsible for not piling
 * up (the queue measurement is single-flight and holds an outage result; the
 * Redis readiness clients are one-shot and disconnected in `finally`).
 */

export type BoundedProbeResult<T> =
  | { outcome: "answered"; value: T; elapsedMs: number }
  | { outcome: "timed_out"; value: null; elapsedMs: number; deadlineMs: number }
  | { outcome: "failed"; value: null; elapsedMs: number };

/** Default deadline for one dependency probe behind an owner page. */
export const OWNER_PROBE_DEADLINE_MS = Number(process.env.OWNER_PROBE_DEADLINE_MS ?? 6000);

export async function boundedProbe<T>(
  work: () => Promise<T>,
  deadlineMs: number = OWNER_PROBE_DEADLINE_MS,
  onFailure?: (err: unknown) => void,
): Promise<BoundedProbeResult<T>> {
  const startedAt = Date.now();
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<T>;
  try {
    // Adopted ONCE into a native promise. A lazy thenable (a Prisma query
    // starts when it is first awaited) must be started exactly once, however
    // many times this function then observes it.
    running = Promise.resolve(work());
  } catch (err) {
    onFailure?.(err);
    return { outcome: "failed", value: null, elapsedMs: Date.now() - startedAt };
  }
  const timedOut = Symbol("timed_out");
  try {
    const winner = await Promise.race([
      running,
      new Promise<typeof timedOut>((resolve) => {
        timer = setTimeout(() => resolve(timedOut), Math.max(1, deadlineMs));
        // The API process must not be held open by a probe timer.
        timer.unref?.();
      }),
    ]);
    if (winner === timedOut) {
      // Whatever the abandoned work does later, it must not crash the process.
      running.catch(() => undefined);
      return {
        outcome: "timed_out",
        value: null,
        elapsedMs: Date.now() - startedAt,
        deadlineMs,
      };
    }
    return { outcome: "answered", value: winner as T, elapsedMs: Date.now() - startedAt };
  } catch (err) {
    onFailure?.(err);
    return { outcome: "failed", value: null, elapsedMs: Date.now() - startedAt };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The operator-facing sentence for a probe that produced no value. */
export function probeFailureSentence(
  label: string,
  result: { outcome: "timed_out" | "failed"; deadlineMs?: number },
): string {
  return result.outcome === "timed_out"
    ? `${label} did not answer within ${Math.round((result.deadlineMs ?? OWNER_PROBE_DEADLINE_MS) / 1000)}s. Its state is not known for this evaluation; this is not a healthy reading.`
    : `${label} could not be read this cycle. Its state is not known; this is not a healthy reading.`;
}
