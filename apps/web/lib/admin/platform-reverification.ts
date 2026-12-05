/**
 * OA-23 / OA-34 — THE PLATFORM ADMIN CONTEXT LAPSED; THE SESSION DID NOT.
 *
 * Platform administration needs a second factor verified within the previous
 * 30 minutes. When that lapses the API answers an admin call with
 * `403 … reason: PLATFORM_ADMIN_REVERIFICATION_REQUIRED`. The person is still
 * signed in, and whatever they were typing is still on the page; what they
 * need is to answer one challenge and have the SAME request go again.
 *
 * So this is handled where every request passes — `apiFetch` — and not by each
 * of forty admin pages: the refused request waits here while the admin shell
 * (which registers the handler) shows the verification dialog, and is repeated
 * once when it is answered. The refusal happens at the gate, before any route
 * handler runs, so repeating a write is safe. Concurrent refusals share ONE
 * dialog. With no handler mounted (outside the admin shell), or when the
 * person closes the dialog, the original refusal is thrown unchanged.
 *
 * No import from `lib/api`: that module imports this one.
 */
export const PLATFORM_ADMIN_REVERIFICATION_REQUIRED = "PLATFORM_ADMIN_REVERIFICATION_REQUIRED";
export const PLATFORM_ADMIN_MFA_REQUIRED = "PLATFORM_ADMIN_MFA_REQUIRED";
/** The step-up purpose whose approval renews the platform admin context. */
export const PLATFORM_ADMIN_REVERIFY_PURPOSE = "PLATFORM_ADMIN_REVERIFY";

type RefusalLike = {
  statusCode?: number;
  details?: { reason?: unknown } | null;
  body?: { error?: { reason?: unknown; details?: { reason?: unknown } | null } } | null;
};

/** The platform gate's machine-readable reason on a 403, wherever the route put it. */
export function platformVerificationRefusalReason(err: unknown): string | null {
  const e = err as RefusalLike | null | undefined;
  if (!e || typeof e !== "object" || e.statusCode !== 403) return null;
  const reason = e.details?.reason ?? e.body?.error?.details?.reason ?? e.body?.error?.reason;
  return reason === PLATFORM_ADMIN_REVERIFICATION_REQUIRED || reason === PLATFORM_ADMIN_MFA_REQUIRED
    ? reason
    : null;
}

export function isPlatformReverificationRequired(err: unknown): boolean {
  return platformVerificationRefusalReason(err) === PLATFORM_ADMIN_REVERIFICATION_REQUIRED;
}

/** Resolves true when the person verified, false when they did not. Never rejects. */
export type PlatformReverificationHandler = () => Promise<boolean>;

let handler: PlatformReverificationHandler | null = null;
let inFlight: Promise<boolean> | null = null;

/** Mounted by the admin shell. Returns the un-register function. */
export function registerPlatformReverificationHandler(next: PlatformReverificationHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/**
 * Ask the mounted handler to verify. Every caller that arrives while one
 * verification is open waits on the same one. False when nothing is mounted.
 */
export function requestPlatformReverification(): Promise<boolean> {
  if (inFlight) return inFlight;
  const current = handler;
  if (!current) return Promise.resolve(false);
  const run = current()
    .catch(() => false)
    .finally(() => {
      if (inFlight === run) inFlight = null;
    });
  inFlight = run;
  return run;
}

/** Test seam: forget the handler and any open verification. */
export function resetPlatformReverificationForTests(): void {
  handler = null;
  inFlight = null;
}
