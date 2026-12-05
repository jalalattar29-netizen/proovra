"use client";

/**
 * OA-34 / OA-23 — "VERIFICATION REQUIRED", NOT A CONSOLE WHERE EVERY CALL FAILS.
 *
 * Platform administration needs a second factor verified within the previous
 * 30 minutes. The context envelope says whether THIS session has one
 * (`platform.adminVerification`). Before this, an administrator whose session
 * lacked it was shown the whole console and then a 403 from every tile.
 *
 * WHAT THIS DOES
 *   - `mfa_sign_in_required` (the session never verified a second factor):
 *     the console is replaced by a statement of what is needed and where to
 *     go. Nothing is fetched behind it.
 *   - `reverification_required` at arrival: the console is replaced by
 *     "Verify to continue", which opens the shared step-up dialog for the
 *     PLATFORM_ADMIN_REVERIFY purpose. Verifying keeps the person signed in
 *     and then shows the console.
 *   - a lapse WHILE the console is open: the console is NOT unmounted — a
 *     form half filled in stays as it is. The request that was refused waits
 *     (lib/admin/platform-reverification.ts, through `apiFetch`), the same
 *     dialog opens over the page, and the request goes again when answered.
 *     A banner offers the verification too, in case nothing is waiting.
 *
 * The server is the authority throughout: this only decides what to render.
 * An API older than the field (undefined) renders the console, which is what
 * that API enforces.
 */

import * as React from "react";

import { Button } from "../ui/Button";
import { StepUpModal, useStepUpAction } from "../identity-security/StepUpModal";
import {
  PLATFORM_ADMIN_REVERIFY_PURPOSE,
  registerPlatformReverificationHandler,
  requestPlatformReverification,
} from "../../lib/admin/platform-reverification";
import { useActiveWorkspaceId, useOptionalPlatformContext } from "../../lib/platform-context";
import type { PlatformContextEnvelope } from "../../lib/platform-context/types";

export type PlatformAdminVerificationState =
  | "verified"
  | "reverification_required"
  | "mfa_sign_in_required";

/** What the envelope says about this session's admin context. Exported for the shell's other entry points. */
export function platformAdminVerificationOf(
  envelope: Pick<PlatformContextEnvelope, "platform"> | null | undefined,
): PlatformAdminVerificationState | null {
  const platform = envelope?.platform;
  if (!platform?.isPlatformAdmin) return null;
  const state = platform.adminVerification;
  if (state === "reverification_required" || state === "mfa_sign_in_required") return state;
  // "verified", or an API that predates the field.
  return "verified";
}

function currentEnvelope(
  ctx: ReturnType<typeof useOptionalPlatformContext>,
): PlatformContextEnvelope | null {
  const state = ctx?.state;
  if (!state) return null;
  if (state.name === "READY") return state.envelope;
  if (state.name === "SWITCHING") return state.previous;
  if (state.name === "FAILED" && state.previous) return state.previous;
  return null;
}

/** The refusal the step-up dialog starts from: built here, never sent by a route for this purpose. */
function reverifyChallengeRequest(teamId: string | null): Error {
  const err = new Error("Platform administration verification required.") as Error & {
    code: string;
    statusCode: number;
    details: Record<string, unknown>;
  };
  err.code = "STEP_UP_REQUIRED";
  err.statusCode = 401;
  err.details = { purpose: PLATFORM_ADMIN_REVERIFY_PURPOSE, resourceKind: null, resourceId: null, teamId };
  return err;
}

export function PlatformAdminVerificationGate({ children }: { children: React.ReactNode }) {
  const ctx = useOptionalPlatformContext();
  const teamId = useActiveWorkspaceId();
  const stepUp = useStepUpAction({ teamId });
  const verification = platformAdminVerificationOf(currentEnvelope(ctx));

  // Once the console has been shown in this visit it is never swapped out for
  // the panel: a lapse must not discard what the person was doing.
  const [consoleShown, setConsoleShown] = React.useState(verification === "verified" || verification === null);
  React.useEffect(() => {
    if (verification === "verified" || verification === null) setConsoleShown(true);
  }, [verification]);

  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  const refresh = ctx?.refresh;
  const stepUpRef = React.useRef(stepUp);
  stepUpRef.current = stepUp;
  const teamIdRef = React.useRef(teamId);
  teamIdRef.current = teamId;

  // The one verification every waiting request shares.
  React.useEffect(() => {
    return registerPlatformReverificationHandler(async () => {
      try {
        await stepUpRef.current.runStepUpAction(async (headers) => {
          // First pass: ask for the challenge. Second pass (the dialog calls
          // again with the approved challenge): the approval is already
          // recorded server-side for this session, so there is nothing to send.
          if (!headers) throw reverifyChallengeRequest(teamIdRef.current);
          return true;
        });
      } catch {
        return false;
      }
      // The envelope's own statement of the state follows the verification.
      if (refresh) await refresh().catch(() => undefined);
      return true;
    });
  }, [refresh]);

  const verifyNow = React.useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const ok = await requestPlatformReverification();
    setBusy(false);
    if (ok) setConsoleShown(true);
    else setNotice("Not verified. Platform administration stays locked until you verify; you are still signed in.");
  }, [busy]);

  const needsSignIn = verification === "mfa_sign_in_required";
  const needsReverify = verification === "reverification_required";

  // OA-25 — arriving here (the account menu's "Platform admin · Verification
  // required" entry, a bookmark, a link) with a lapsed window opens the
  // verification dialog straight away, once: the entry leads to the question,
  // not to a page that waits to be asked. Closing it leaves the panel and its
  // button.
  const autoOpened = React.useRef(false);
  React.useEffect(() => {
    if (!needsReverify || consoleShown || autoOpened.current) return;
    autoOpened.current = true;
    void verifyNow();
  }, [needsReverify, consoleShown, verifyNow]);

  let body: React.ReactNode;
  if (needsSignIn) {
    body = (
      <section
        className="admin-premium-shell"
        role="region"
        aria-labelledby="platform-admin-verification-title"
        data-platform-admin-verification="mfa_sign_in_required"
      >
        <div className="app-alert app-alert--warning" style={{ maxWidth: 720 }}>
          <h1 id="platform-admin-verification-title" style={{ fontSize: 18, margin: "0 0 8px" }}>
            Verification required
          </h1>
          <p style={{ margin: "0 0 8px" }}>
            Your account holds platform administration, but this session was not verified with a second factor, so
            the console is not shown. Nothing is wrong with your account and you are still signed in.
          </p>
          <p style={{ margin: "0 0 12px" }} data-platform-admin-verification-sign-in>
            Sign out and sign in again with your second factor, completing the second-factor check. If you have not
            set up a second factor yet, set one up first.
          </p>
          <a className="app-link" href="/settings#security" data-platform-admin-verification-enrol>
            Open two-factor settings
          </a>
        </div>
      </section>
    );
  } else if (needsReverify && !consoleShown) {
    body = (
      <section
        className="admin-premium-shell"
        role="region"
        aria-labelledby="platform-admin-verification-title"
        data-platform-admin-verification="reverification_required"
      >
        <div className="app-alert app-alert--warning" style={{ maxWidth: 720 }}>
          <h1 id="platform-admin-verification-title" style={{ fontSize: 18, margin: "0 0 8px" }}>
            Verification required
          </h1>
          <p style={{ margin: "0 0 12px" }}>
            Platform administration needs your second factor verified within the last 30 minutes. Verify to
            continue — you stay signed in.
          </p>
          <Button variant="primary" onClick={() => void verifyNow()} disabled={busy} data-platform-admin-verify>
            {busy ? "Verifying…" : "Verify to continue"}
          </Button>
          {notice ? (
            <p role="alert" style={{ margin: "12px 0 0" }} data-platform-admin-verification-notice>
              {notice}
            </p>
          ) : null}
        </div>
      </section>
    );
  } else {
    body = (
      <>
        {needsReverify ? (
          <div
            className="app-alert app-alert--warning"
            role="status"
            style={{ margin: "0 0 12px", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}
            data-platform-admin-verification="lapsed"
          >
            <span>
              Verification required: platform administration needs your second factor verified again. What you have
              entered is kept.
            </span>
            <Button size="sm" variant="secondary" onClick={() => void verifyNow()} disabled={busy} data-platform-admin-verify>
              {busy ? "Verifying…" : "Verify to continue"}
            </Button>
            {notice ? (
              <span role="alert" data-platform-admin-verification-notice>
                {notice}
              </span>
            ) : null}
          </div>
        ) : null}
        {children}
      </>
    );
  }

  return (
    <>
      {body}
      {/* A sibling of everything above — never inside a page's own <form> (OA-01). */}
      <StepUpModal control={stepUp} />
    </>
  );
}
