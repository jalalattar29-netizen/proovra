"use client";
import {useClosureCopy} from "../../lib/closure-copy/use-closure-copy";

/**
 * Phase G3 (G2.x closure) — Step-up modal infrastructure.
 *
 * Detects `STEP_UP_REQUIRED` API errors and presents a reusable
 * re-auth flow that retries the original action exactly once after
 * the operator confirms a step-up challenge. The modal NEVER bypasses
 * step-up — it composes with the existing `requireStepUpForSensitiveAction`
 * middleware that lives on the backend.
 *
 * Architecture:
 *
 *   1. Operator clicks a sensitive button (e.g. approve, escalation
 *      resolve, sensitive export).
 *   2. The button handler calls `runStepUpAction(action)` from the
 *      `useStepUpAction()` hook.
 *   3. `action` is invoked. If the backend returns 401 STEP_UP_REQUIRED
 *      with `error.details.purpose` (Phase 25/F contract), the hook
 *      captures the purpose + resource ids and surfaces the modal.
 *   4. The operator confirms the challenge (existing POST
 *      /v1/identity-security/step-up/start +  /step-up/check flow).
 *      The modal asks them to enter the code they received.
 *   5. On successful verification the hook re-invokes `action` with
 *      the `x-proovra-step-up-challenge-id` header set. The retry
 *      happens at most once — if it fails again the modal renders the
 *      failure state and the operator must restart deliberately.
 *
 * Hard rules:
 *   * No bypass path. The challenge id is the only way past the gate.
 *   * Single retry. Multiple retries would create an unbounded
 *     friction loop and obscure persistent backend rejections.
 *   * Cancel does NOT mutate anything (`action` is invoked with
 *     `STEP_UP_CANCEL` propagated to the caller, never silently
 *     dropped).
 *   * Keyboard accessible — Escape closes the modal; Enter submits
 *     the code; focus is trapped while open.
 */

import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  reauthRequiredSentence,
  stepUpEnrollmentSentence,
  stepUpReasonSentence,
} from "@proovra/shared/user-facing-errors";

import { apiFetch, setApiToken } from "../../lib/api";
import { isPersistenceFailure } from "../../lib/feedback/save-failure";
import { getPasskeyAssertion } from "../../lib/identity/webauthn";
import { useDialogFocus } from "../../lib/ui/dialogFocus";

export type StepUpRequiredDetails = {
  purpose: string;
  resourceKind: string | null;
  resourceId: string | null;
  /**
   * T-028 (additive) — WHY the server asked: `policy_flag:<flag>`,
   * `elevated_session_risk`, `save_policy_requires_mfa`, … Rendered as a
   * sentence; absent on routes that name none.
   */
  reason?: string | null;
  /**
   * OA-13 — what the person is confirming, in the caller's words. A purpose is
   * shared by several actions (ORG_SECURITY_POLICY_UPDATE gates the security
   * policy, support-access requests, their approval and break-glass), so its
   * one label named the wrong action for all but one of them: a customer
   * approving support access was asked to confirm "Change the organization
   * security policy". Presentation only; the server's binding is unchanged.
   */
  actionTitle?: string | null;
};

export type StepUpAction<T> = (headers?: Record<string, string>) => Promise<T>;

type ApiErrorLike = {
  code?: string;
  statusCode?: number;
  details?: Record<string, unknown> | undefined;
  message?: string;
};

function isStepUpRequiredError(err: unknown): err is ApiErrorLike {
  if (!err || typeof err !== "object") return false;
  const e = err as ApiErrorLike;
  return e.code === "STEP_UP_REQUIRED" && e.statusCode === 401;
}

/** True when the person closed the challenge: nothing failed, so nothing is reported. */
export function isStepUpCancelled(err: unknown): boolean {
  return (err as ApiErrorLike | null | undefined)?.code === "STEP_UP_CANCEL";
}

/**
 * T-029 — a privileged action needs a RECENT sign-in (`401 reauth_required`).
 * The session is valid for everything else, so this is never "signed out".
 */
export function isReauthRequiredError(err: unknown): err is ApiErrorLike {
  if (!err || typeof err !== "object") return false;
  const e = err as ApiErrorLike;
  return e.code === "reauth_required" && e.statusCode === 401;
}

/** Which dialog state the person left when they closed it (T-027). */
export type StepUpCancelStage = "challenge" | "enrollment_required" | "reauth_required";

/**
 * T-027 — the inline line a caller shows after the dialog was closed. Closing
 * the enrolment or re-sign-in state is not "cancelling a confirmation": the
 * person had nothing to confirm with yet, so the sentence says what is needed
 * instead. `fallback` is the caller's own sentence for an ordinary cancel.
 */
export function stepUpCancelMessage(err: unknown, fallback: string): string {
  const stage = (err as { stage?: StepUpCancelStage } | null | undefined)?.stage;
  if (stage === "enrollment_required") {
    return "Nothing was recorded. This action needs a second factor: set one up under Settings → Security, then try again.";
  }
  if (stage === "reauth_required") {
    return "Nothing was recorded. Sign in again when you're ready, then try again — what you typed is still here.";
  }
  return fallback;
}

function extractDetails(
  details: Record<string, unknown> | undefined,
): StepUpRequiredDetails {
  return {
    purpose:
      details && typeof details.purpose === "string" ? details.purpose : "SENSITIVE_ACTION",
    resourceKind:
      details && typeof details.resourceKind === "string"
        ? details.resourceKind
        : null,
    resourceId:
      details && typeof details.resourceId === "string"
        ? details.resourceId
        : null,
    reason: details && typeof details.reason === "string" ? details.reason : null,
  };
}

/** The current page, as the place a sign-in or enrolment returns to. */
function currentReturnPath(): string {
  if (typeof window === "undefined") return "/";
  const { pathname, search, hash } = window.location;
  return `${pathname}${search}${hash}`;
}

/**
 * 2026-12-01 — a return destination is a SAME-ORIGIN PATH or nothing: it must
 * start with one "/", carry no scheme, host, backslash or control character.
 * Anything else falls back to "/" so a crafted value can never send the person
 * to another site after enrolment or sign-in.
 */
export function safeSameOriginPath(value: string | null | undefined, fallback = "/"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  // eslint-disable-next-line no-control-regex
  if (value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return fallback;
  return value;
}

/** Settings → Security, remembering where to come back to (T-027). */
export function stepUpEnrollmentHref(returnTo: string = currentReturnPath()): string {
  return `/settings?returnTo=${encodeURIComponent(safeSameOriginPath(returnTo))}#security`;
}

/**
 * T-029 — the separate sign-in window. It ends on /auth/reauth-complete, which
 * tells the person to come back here; this page (and the text in its forms)
 * stays as it was.
 */
export const REAUTH_COMPLETE_PATH = "/auth/reauth-complete";
export const REAUTH_SIGN_IN_HREF = `/login?reauth=1&next=${encodeURIComponent(REAUTH_COMPLETE_PATH)}`;

/** R697-01 — shown when the account that started the action could not be read. */
export const INITIATOR_UNKNOWN_NOTICE =
  "We couldn't confirm which account you're signed in as, so the sign-in window isn't offered yet. Nothing was run and what you typed is kept.";

/** Indirection so tests can observe the sign-in window without opening one. */
export const reauthWindow = {
  open(url: string): boolean {
    if (typeof window === "undefined") return false;
    return window.open(url, "proovra-reauth", "popup,width=520,height=760") !== null;
  },
};

// ---------------------------------------------------------------------------
// useStepUpAction hook
// ---------------------------------------------------------------------------

/**
 * 2026-12-02 (R697-01) — the account that started a sign-in continuation.
 * "pending": being read; "failed": could not be read (Retry or Cancel);
 * "known": read before any sign-in window opened.
 */
export type InitiatorIdentity =
  | { status: "pending" }
  | { status: "failed" }
  | { status: "known"; userId: string };

type ModalState =
  | { kind: "idle" }
  | { kind: "starting"; details: StepUpRequiredDetails; teamId: string | null }
  | {
      kind: "verifying";
      details: StepUpRequiredDetails;
      teamId: string | null;
      challengeId: string;
      /**
       * PHASE 13 (NEW-058) — the MASK of the enrolled factor the code went to,
       * replacing the `phone` this state used to carry.
       *
       * The old field was the destination the OPERATOR typed, and it was sent
       * back to `/step-up/check` as if it were authoritative. It never was:
       * the whole defect NEW-058 closes is that a caller-chosen destination
       * proves possession of nothing. This is display-only — the server
       * re-resolves the destination from the factor the challenge was minted
       * against, and there is no route that would return the full value.
       */
      destinationMask: string | null;
      /**
       * PV-STEPUP-001 — which factor this challenge is answered with. The
       * server chooses (an authenticator app when the account has one, else
       * the enrolled phone) and says which, so the label never claims a code
       * was sent when none was.
       */
      method: StepUpMethod;
      /** A switch to the other factor was refused; shown beside the form. */
      notice: string | null;
      /**
       * 2026-10-28 — the authenticator ladder: every kind this person may
       * answer with (strongest first, policy-narrowed by the server), the
       * WebAuthn options for a passkey, and the system-browser URL for an
       * Organization sign-in.
       */
      availableMethods: StepUpMethod[];
      passkeyOptions: Record<string, unknown> | null;
      handoffUrl: string | null;
      /** A passkey ceremony or IdP window is in progress. */
      working: boolean;
      /**
       * 2026-12-01 — PRIMARY_REAUTH only: how this account can confirm it's
       * them, as the server said (`password`, `sign_in_again`).
       */
      reauthMethods: string[];
      /**
       * 2026-12-02 (R697-01) — PRIMARY_REAUTH only: the account that started
       * this challenge, read with the tab's own credential BEFORE any sign-in
       * window can open. "Sign in again" stays unavailable until it is known.
       */
      initiator?: InitiatorIdentity;
    }
  | {
      kind: "enrollment_required";
      reason: string | null;
      /** 2026-12-01 — the factor kinds the server said this action accepts. */
      acceptedFactors: string[] | null;
    }
  | {
      /**
       * T-029 — the action needs a recent sign-in. The page and its typed
       * text stay; the person signs in again in a separate window and then
       * chooses Continue, which re-runs the action ONCE. Nothing runs on its
       * own.
       */
      kind: "reauth_required";
      details: Record<string, unknown> | null;
      /**
       * Who was signed in when the refusal came, so a different account never
       * continues. 2026-12-02 (R697-01): read before the sign-in window can
       * open; while it is not "known" the window is not offered and Continue
       * runs nothing (it used to run when this was still unknown).
       */
      initiator: InitiatorIdentity;
      signInOpened: boolean;
      notice: string | null;
      working: boolean;
    }
  | {
      kind: "failed";
      reason: string;
      /** Present when starting again can succeed (e.g. a rejected code). */
      restart: { details: StepUpRequiredDetails; teamId: string | null } | null;
    }
  | { kind: "retrying" };

/**
 * 2026-12-01 — PRIMARY_REAUTH is not a second factor: it is the server's
 * fresh primary reauthentication (password, or a new sign-in) offered only to
 * an eligible Team policy manager without a factor. It is never a switch target.
 */
export type StepUpMethod = "PASSKEY" | "IDP_REAUTH" | "TOTP" | "SMS" | "WHATSAPP" | "PRIMARY_REAUTH";

const METHOD_SWITCH_LABEL: Record<StepUpMethod, string> = {
  PASSKEY: "Use a passkey or security key instead",
  IDP_REAUTH: "Use your organization's sign-in instead",
  TOTP: "Use an authenticator app instead",
  SMS: "Use a text message instead",
  WHATSAPP: "Use WhatsApp instead",
  PRIMARY_REAUTH: "Confirm with your password or a fresh sign-in instead",
};

const METHOD_MISSING_NOTICE: Record<StepUpMethod, string> = {
  PASSKEY: "This account has no passkey or security key set up.",
  IDP_REAUTH: "Your organization's sign-in can't be used for this.",
  TOTP: "This account has no authenticator app set up.",
  SMS: "This account has no verified phone set up.",
  WHATSAPP: "This account has no verified phone set up.",
  PRIMARY_REAUTH: "A second factor is needed here.",
};

/** The message the IdP completion page posts to its opener. */
const IDP_MESSAGE_TYPE = "proovra-step-up-idp";

export function useStepUpAction({
  teamId,
}: {
  /** Active workspace id — required so the step-up challenge is bound to the right tenant. */
  teamId: string | null;
}) {
  const [state, setState] = useState<ModalState>({ kind: "idle" });
  const pendingActionRef = useRef<StepUpAction<unknown> | null>(null);
  const onSuccessRef = useRef<((value: unknown) => void) | null>(null);
  const onFailureRef = useRef<((err: unknown) => void) | null>(null);
  // Advanced by every cancel: a /step-up/start answer that lands after the
  // operator cancelled belongs to a flow that no longer exists and must not
  // reopen the dialog (or reach retryWithChallenge).
  const flowRef = useRef(0);

  /**
   * 2026-12-02 (R697-01) — read the account that starts a sign-in
   * continuation. Called only while no sign-in window has been opened for this
   * flow, so the answer is the initiating account, never one that signed in
   * since. Each lookup has its own number: a late answer of an earlier lookup
   * (or of a cancelled flow) is ignored. Errors become "failed", never a
   * silently unknown identity.
   */
  const lookupRef = useRef(0);
  const lookupInitiator = useCallback(() => {
    const flow = flowRef.current;
    lookupRef.current += 1;
    const lookup = lookupRef.current;
    const settle = (initiator: InitiatorIdentity) => {
      if (flowRef.current !== flow || lookupRef.current !== lookup) return;
      setState((s) => {
        if (s.kind === "reauth_required" && !s.signInOpened && s.initiator.status === "pending") {
          return { ...s, initiator };
        }
        if (s.kind === "verifying" && s.method === "PRIMARY_REAUTH" && s.initiator?.status === "pending") {
          return { ...s, initiator };
        }
        return s;
      });
    };
    void apiFetch("/v1/auth/me")
      .then((me) => {
        const id = (me as { user?: { id?: unknown } } | null)?.user?.id;
        settle(typeof id === "string" && id.length > 0 ? { status: "known", userId: id } : { status: "failed" });
      })
      .catch(() => settle({ status: "failed" }));
  }, []);

  /** Retry a failed identity read (only before a sign-in window was opened). */
  const retryInitiatorLookup = useCallback(() => {
    setState((s) => {
      if (s.kind === "reauth_required" && !s.signInOpened && s.initiator.status === "failed") {
        return { ...s, initiator: { status: "pending" }, notice: null };
      }
      if (s.kind === "verifying" && s.method === "PRIMARY_REAUTH" && s.initiator?.status === "failed") {
        return { ...s, initiator: { status: "pending" }, notice: null };
      }
      return s;
    });
    // The answer is applied only to a state that is still "pending" (above).
    lookupInitiator();
  }, [lookupInitiator]);

  const closeIdle = useCallback(() => {
    setState({ kind: "idle" });
  }, []);

  /**
   * Retry the original action exactly once with the challenge id in the
   * header. The middleware consumes it atomically.
   */
  const retryWithChallenge = useCallback(async (challengeId: string) => {
    setState({ kind: "retrying" });
    const onSuccess = onSuccessRef.current;
    const onFail = onFailureRef.current;
    const action = pendingActionRef.current;
    if (!action) {
      setState({ kind: "idle" });
      return;
    }
    try {
      const value = await action({
        "x-proovra-step-up-challenge-id": challengeId,
      });
      pendingActionRef.current = null;
      onSuccessRef.current = null;
      onFailureRef.current = null;
      setState({ kind: "idle" });
      if (onSuccess) onSuccess(value);
    } catch (err) {
      pendingActionRef.current = null;
      onSuccessRef.current = null;
      onFailureRef.current = null;
      setState({
        kind: "failed",
        // 2026-12-02 — a server/connection failure after the confirmation is not
        // explained with the generic "evidence data" sentence: the page that asked
        // states what failed in its own words; this dialog only says so neutrally.
        reason: isPersistenceFailure(err)
          ? `The action did not complete. Close this to return to the page; what you entered there is kept.${
              toSafeUserError(err).supportReference ? ` Reference: ${toSafeUserError(err).supportReference}` : ""
            }`
          : toSafeUserError(err, { message: "Action failed after step-up." }).message,
        // The elevation was spent on this attempt; there is nothing to
        // restart from inside the modal.
        restart: null,
      });
      if (onFail) onFail(err);
    }
  }, []);

  const runStepUpAction = useCallback(
    /**
     * `options.teamId` binds the challenge to the RECORD's workspace when it
     * is not the active one — a list that spans workspaces (Cases) deletes a
     * case of workspace B while A is active, and a challenge minted for A is
     * refused for B. Defaults to the hook's workspace.
     */
    async <T,>(action: StepUpAction<T>, options?: { teamId?: string | null; title?: string }): Promise<T> => {
      try {
        return await action();
      } catch (err) {
        if (isReauthRequiredError(err)) {
          return new Promise<T>((resolve, reject) => {
            pendingActionRef.current = action as StepUpAction<unknown>;
            onSuccessRef.current = (value) => resolve(value as T);
            onFailureRef.current = (e) => reject(e);
            setState({
              kind: "reauth_required",
              details: err.details ?? null,
              initiator: { status: "pending" },
              signInOpened: false,
              notice: null,
              working: false,
            });
            // Who is signed in now, read with the same credential before the
            // sign-in window can be opened, so Continue can refuse to run the
            // action as a different account (R697-01).
            lookupInitiator();
          });
        }
        if (!isStepUpRequiredError(err)) {
          throw err;
        }
        // Step-up gate hit — surface the modal and wait for the user
        // to either confirm the challenge (resolves with retry) or
        // cancel (rejects with the original error).
        return new Promise<T>((resolve, reject) => {
          pendingActionRef.current = action as StepUpAction<unknown>;
          onSuccessRef.current = (value) => resolve(value as T);
          onFailureRef.current = (e) => reject(e);
          // PRO-A1Z-02 / PRO-O1Z-04 — the challenge is minted in the workspace
          // the server will consume it against: the caller's per-action
          // workspace, else the one the refusal names, else the page's.
          const refusalTeamId =
            err.details && typeof err.details.teamId === "string" ? err.details.teamId : null;
          setState({
            kind: "starting",
            details: { ...extractDetails(err.details), actionTitle: options?.title ?? null },
            teamId: options?.teamId ?? refusalTeamId ?? teamId,
          });
        });
      }
    },
    [teamId, lookupInitiator],
  );

  const stateKindRef = useRef<ModalState["kind"]>("idle");
  stateKindRef.current = state.kind;

  const cancel = useCallback(() => {
    const onFail = onFailureRef.current;
    const stage: StepUpCancelStage =
      stateKindRef.current === "enrollment_required"
        ? "enrollment_required"
        : stateKindRef.current === "reauth_required"
          ? "reauth_required"
          : "challenge";
    flowRef.current += 1;
    pendingActionRef.current = null;
    onSuccessRef.current = null;
    onFailureRef.current = null;
    setState({ kind: "idle" });
    if (onFail) {
      const cancelErr = new Error("Step-up cancelled by operator");
      (cancelErr as ApiErrorLike).code = "STEP_UP_CANCEL";
      // T-027 — which state was closed, so the caller's line can say what is
      // needed instead of "cancelled" when there was nothing to confirm with.
      (cancelErr as unknown as { stage: StepUpCancelStage }).stage = stage;
      onFail(cancelErr);
    }
  }, []);

  /** T-029 — open the separate sign-in window; the page stays as it is. */
  const openReauthSignIn = useCallback(() => {
    // R697-01 — never before the initiating account is known.
    if (state.kind !== "reauth_required" || state.initiator.status !== "known") return;
    const opened = reauthWindow.open(REAUTH_SIGN_IN_HREF);
    setState((s) =>
      s.kind === "reauth_required"
        ? {
            ...s,
            signInOpened: true,
            notice: opened
              ? null
              : "Your browser blocked the sign-in window. Use the link below to sign in in a new tab, then come back and choose Continue.",
          }
        : s,
    );
  }, [state]);

  /**
   * T-029 — the person says they have signed in again. The fresh session is
   * the browser's session cookie; the in-memory credential this tab started
   * with is the old one and would win, so it is dropped. The action runs once,
   * now, because the person asked — never on its own. A different account, or
   * no fresh sign-in yet, does not run it.
   */
  const continueAfterReauth = useCallback(async () => {
    if (state.kind !== "reauth_required") return;
    const current = state;
    // R697-01 — the initiating account must be known (read before the sign-in
    // window opened); otherwise nothing runs. Fail closed, keep the draft.
    if (current.initiator.status !== "known") {
      setState({
        ...current,
        working: false,
        notice: "We couldn't confirm which account started this, so nothing was run. Choose Not now and try the action again.",
      });
      return;
    }
    const initiatorId = current.initiator.userId;
    setState({ ...current, working: true, notice: null });
    setApiToken(null);
    let meId: string | null = null;
    try {
      const me = (await apiFetch("/v1/auth/me")) as { user?: { id?: unknown } } | null;
      meId = typeof me?.user?.id === "string" ? me.user.id : null;
    } catch {
      meId = null;
    }
    if (!meId) {
      setState({ ...current, working: false, notice: "We couldn't confirm the new sign-in. Sign in again, then choose Continue." });
      return;
    }
    if (meId !== initiatorId) {
      setState({
        ...current,
        working: false,
        notice: "A different account signed in, so nothing was run. Reload the page to continue as that account.",
      });
      return;
    }
    const action = pendingActionRef.current;
    if (!action) {
      setState({ kind: "idle" });
      return;
    }
    try {
      const value = await action();
      const onSuccess = onSuccessRef.current;
      pendingActionRef.current = null;
      onSuccessRef.current = null;
      onFailureRef.current = null;
      setState({ kind: "idle" });
      if (onSuccess) onSuccess(value);
    } catch (err) {
      if (isReauthRequiredError(err)) {
        setState({
          ...current,
          working: false,
          notice: "That sign-in is not recent enough yet. Sign in again, then choose Continue.",
        });
        return;
      }
      if (isStepUpRequiredError(err)) {
        // The fresh sign-in passed the window; the action still needs a
        // second factor (flag or risk): the ordinary challenge takes over.
        const refusalTeamId =
          err.details && typeof err.details.teamId === "string" ? err.details.teamId : null;
        setState({ kind: "starting", details: extractDetails(err.details), teamId: refusalTeamId ?? teamId });
        return;
      }
      const onFail = onFailureRef.current;
      pendingActionRef.current = null;
      onSuccessRef.current = null;
      onFailureRef.current = null;
      setState({
        kind: "failed",
        reason: toSafeUserError(err, { message: "The action could not be completed." }).message,
        restart: null,
      });
      if (onFail) onFail(err);
    }
  }, [state, teamId]);

  /**
   * Start a challenge — on entry, or to SWITCH factor while one is in hand.
   *
   * PV-STEPUP-001 — the server chooses the factor (an authenticator app when
   * the account holds one, otherwise the enrolled phone), subject to the
   * purpose's factor policy, and answers WHICH, with the phone's mask when a
   * code was sent. The modal no longer pre-reads the contact-factor roster:
   * that roster knows nothing of authenticator apps, so it told an account
   * holding only TOTP that it had "no verified device" — the exact denial
   * PV-OD-011 retires. The server's `STEP_UP_ENROLLMENT_REQUIRED` is the
   * authority and the only source of that answer.
   *
   * The body never carries a destination (NEW-058): `channel` names a factor
   * KIND the account already holds, never a number, and is sent only when the
   * operator asked to switch.
   */
  const startChallenge = useCallback(
    async (preferred?: StepUpMethod) => {
      const previous = state.kind === "verifying" ? state : null;
      const from =
        state.kind === "starting"
          ? { details: state.details, teamId: state.teamId }
          : previous && preferred
            ? { details: previous.details, teamId: previous.teamId }
            : null;
      // A scheduled start may run after cancel cleared the action, before the next render.
      if (!from || !pendingActionRef.current) return;
      // PRO-A1Z-02 — the stored per-action workspace, not the hook's.
      const challengeTeamId = from.teamId ?? teamId;
      if (!challengeTeamId) {
        setState({
          kind: "failed",
          reason: "Workspace context required.",
          restart: null,
        });
        return;
      }
      const flow = flowRef.current;
      try {
        // `apiFetch` returns the PARSED body and throws on non-2xx.
        const json = (await apiFetch(
          "/v1/identity-security/step-up/start",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              teamId: challengeTeamId,
              purpose: from.details.purpose,
              resourceKind: from.details.resourceKind,
              resourceId: from.details.resourceId,
              ...(preferred ? { channel: preferred } : {}),
            }),
          },
        )) as {
          challenge: { id: string; status?: string };
          method?: StepUpMethod;
          destinationMask?: string | null;
          availableMethods?: StepUpMethod[];
          passkeyOptions?: Record<string, unknown> | null;
          handoffUrl?: string | null;
          reauthMethods?: string[] | null;
        };
        if (flowRef.current !== flow) return;
        // A recent, sufficient Organization sign-in in THIS session can
        // satisfy the step-up outright: the server returns it approved.
        if (json.challenge.status === "APPROVED") {
          await retryWithChallenge(json.challenge.id);
          return;
        }
        setState({
          kind: "verifying",
          details: from.details,
          teamId: challengeTeamId,
          challengeId: json.challenge.id,
          method: json.method ?? "SMS",
          destinationMask:
            typeof json.destinationMask === "string"
              ? json.destinationMask
              : null,
          notice: null,
          availableMethods: Array.isArray(json.availableMethods)
            ? json.availableMethods
            : [],
          passkeyOptions: json.passkeyOptions ?? null,
          handoffUrl: json.handoffUrl ?? null,
          working: false,
          reauthMethods: Array.isArray(json.reauthMethods) ? json.reauthMethods : [],
          ...(json.method === "PRIMARY_REAUTH" ? { initiator: { status: "pending" } as InitiatorIdentity } : {}),
        });
        // R697-01 — read the initiating account now, with the credential that
        // started this challenge, before "Sign in again" can open a window.
        if (json.method === "PRIMARY_REAUTH") lookupInitiator();
      } catch (err) {
        if (flowRef.current !== flow) return;
        const e = err as ApiErrorLike;
        // The server's stable, actionable denial for an account with no
        // second factor it can use here. It is deliberately NOT bucketed with
        // "that code was wrong": one means "set up a factor", the other means
        // "try again".
        const enrollment =
          e?.code === "STEP_UP_ENROLLMENT_REQUIRED" || e?.statusCode === 403;
        if (previous) {
          // A refused SWITCH leaves the challenge already in hand usable.
          setState({
            ...previous,
            notice: enrollment
              ? METHOD_MISSING_NOTICE[preferred ?? previous.method]
              : toSafeUserError(e, {
                  message: "Could not switch verification method.",
                }).message,
          });
          return;
        }
        if (enrollment) {
          // 2026-12-01 — the refusal's own reason (e.g. elevated session risk)
          // wins over the action's, and the accepted kinds are named exactly.
          const raw = err as {
            details?: Record<string, unknown>;
            body?: { error?: { acceptedFactors?: unknown } };
          };
          const refusalReason =
            raw.details && typeof raw.details.reason === "string" ? raw.details.reason : null;
          const acceptedRaw = raw.body?.error?.acceptedFactors;
          const accepted = Array.isArray(acceptedRaw)
            ? (acceptedRaw as unknown[]).filter((k): k is string => typeof k === "string")
            : null;
          setState({
            kind: "enrollment_required",
            reason: refusalReason ?? from.details.reason ?? null,
            acceptedFactors: accepted,
          });
          return;
        }
        setState({
          kind: "failed",
          reason: toSafeUserError(e, {
            message: "Could not start step-up challenge.",
          }).message,
          restart: null,
        });
      }
    },
    [state, teamId, retryWithChallenge, lookupInitiator],
  );

  /** Start over after a refusal that another attempt can overcome. */
  const restart = useCallback(() => {
    if (state.kind !== "failed" || !state.restart) return;
    setState({
      kind: "starting",
      details: state.restart.details,
      teamId: state.restart.teamId,
    });
  }, [state]);

  // OA-01 — one check at a time. The guard below read `state`, which has not
  // changed between two submits in the same tick, so a double press sent the
  // code twice: the server spends an authenticator code once, the second
  // check was refused, and a confirmation that had SUCCEEDED could be replaced
  // on screen by "That code was not accepted".
  const checkInFlightRef = useRef(false);
  const verifyAndRetry = useCallback(
    async (code: string) => {
      if (state.kind !== "verifying") return;
      if (checkInFlightRef.current) return;
      checkInFlightRef.current = true;
      try {
      const restartFrom = { details: state.details, teamId: state.teamId };
      // A rejected code is recoverable by starting again, so the failure
      // offers exactly that. An authenticator code is single-use: the likeliest
      // cause of a rejection straight after a sign-in is re-entering the code
      // that sign-in already spent.
      const rejected: ModalState = {
        kind: "failed",
        reason:
          state.method === "TOTP"
            ? "That code was not accepted. Each authenticator code works once — wait for the next one, then start again."
            : "That code was not accepted. Start again to receive a new code.",
        restart: restartFrom,
      };
      let json: { status: string };
      try {
        // Same contract as `startChallenge`: the parsed body IS the result.
        json = (await apiFetch(
          "/v1/identity-security/step-up/check",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              // PHASE 13 (NEW-058) — no `phone`. `CheckBody` is `.strict()`
              // and the destination is re-resolved from the factor the
              // challenge was minted against, so a caller cannot verify
              // against a different number than the one that was sent to.
              teamId: state.teamId,
              challengeId: state.challengeId,
              code,
            }),
          },
        )) as { status: string };
      } catch (err) {
        const e = err as ApiErrorLike;
        if (e?.statusCode === 400) {
          setState(rejected);
          return;
        }
        setState({
          kind: "failed",
          reason: toSafeUserError(e, {
            message: "Could not verify step-up code.",
          }).message,
          restart: restartFrom,
        });
        return;
      }
      if (json.status !== "approved") {
        setState(rejected);
        return;
      }
      await retryWithChallenge(state.challengeId);
      } finally {
        checkInFlightRef.current = false;
      }
    },
    [state, retryWithChallenge],
  );

  /**
   * 2026-12-01 — answer a PRIMARY_REAUTH challenge with the account's current
   * password. The server spends the challenge on this one attempt and
   * rate-limits attempts per account; a refusal offers "Start again". Nothing
   * is saved unless the server approves, and the page (and its draft) stays.
   */
  const verifyPrimaryPassword = useCallback(
    async (password: string) => {
      if (state.kind !== "verifying" || state.method !== "PRIMARY_REAUTH") return;
      const current = state;
      const restartFrom = { details: current.details, teamId: current.teamId };
      setState({ ...current, working: true, notice: null });
      try {
        const json = (await apiFetch("/v1/identity-security/step-up/check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ teamId: current.teamId, challengeId: current.challengeId, password }),
        })) as { status: string };
        if (json.status !== "approved") throw Object.assign(new Error("denied"), { statusCode: 400 });
      } catch (err) {
        const e = err as ApiErrorLike;
        setState({
          kind: "failed",
          reason:
            e?.statusCode === 429
              ? "Too many attempts. Wait a minute, then start again."
              : e?.statusCode === 400
                ? "That password was not accepted. Start again to try once more."
                : toSafeUserError(e, { message: "Could not confirm it's you." }).message,
          restart: restartFrom,
        });
        return;
      }
      await retryWithChallenge(current.challengeId);
    },
    [state, retryWithChallenge],
  );

  /**
   * 2026-12-01 — confirm with a fresh sign-in instead (any primary method:
   * password, Google, Apple), in a SEPARATE window — never a logout here. The
   * new sign-in is a new session; Continue re-runs the action once, the server
   * asks again, and the challenge for the new, minutes-old session is approved
   * from the server-recorded sign-in time.
   */
  const signInAgainForReauth = useCallback(() => {
    if (state.kind !== "verifying" || state.method !== "PRIMARY_REAUTH") return;
    // R697-01 — the window opens only once the account that started this
    // challenge is known (read before any window). The identity is carried
    // over, never read again after the window opened.
    const initiator = state.initiator;
    if (!initiator || initiator.status !== "known") return;
    const opened = reauthWindow.open(REAUTH_SIGN_IN_HREF);
    setState({
      kind: "reauth_required",
      details: { reason: "confirm_identity" },
      initiator,
      signInOpened: true,
      notice: opened
        ? null
        : "Your browser blocked the sign-in window. Use the link below to sign in in a new tab, then come back and choose Continue.",
      working: false,
    });
  }, [state]);

  /**
   * 2026-10-28 — answer a PASSKEY challenge: the browser asks the
   * authenticator to sign the server's challenge (user verification
   * required), and the assertion is checked server-side. Cancelling the
   * system prompt changes nothing and leaves the challenge to try again.
   */
  const verifyPasskey = useCallback(async () => {
    if (state.kind !== "verifying" || state.method !== "PASSKEY" || !state.passkeyOptions) {
      return;
    }
    const current = state;
    const restartFrom = { details: current.details, teamId: current.teamId };
    setState({ ...current, working: true, notice: null });
    const result = await getPasskeyAssertion(current.passkeyOptions as Record<string, unknown>);
    if (result.status === "cancelled") {
      setState({
        ...current,
        working: false,
        notice: "The passkey prompt was closed. Try again, or use another method.",
      });
      return;
    }
    if (result.status !== "ok") {
      setState({
        ...current,
        working: false,
        notice:
          result.status === "unsupported"
            ? "This browser can't use passkeys. Use another method."
            : "The passkey couldn't be used. Try again, or use another method.",
      });
      return;
    }
    try {
      const json = (await apiFetch("/v1/identity-security/step-up/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId: current.teamId,
          challengeId: current.challengeId,
          assertion: result.assertion,
        }),
      })) as { status: string };
      if (json.status !== "approved") throw new Error("not approved");
    } catch {
      setState({
        kind: "failed",
        reason: "That passkey was not accepted. Start again to try once more.",
        restart: restartFrom,
      });
      return;
    }
    await retryWithChallenge(current.challengeId);
  }, [state, retryWithChallenge]);

  /**
   * 2026-10-28 — answer an IDP_REAUTH challenge: the Organization's own
   * sign-in runs in a popup (forced, assurance-checked by the server). The
   * popup's completion page posts back to this window; the challenge's
   * status is then read from the server, which is the only authority on
   * whether it was approved. A blocked popup falls back to a link and a
   * "check again" button.
   */
  const startIdpReauth = useCallback(() => {
    if (state.kind !== "verifying" || state.method !== "IDP_REAUTH" || !state.handoffUrl) {
      return;
    }
    const current = state;
    const url = state.handoffUrl;
    const popup = window.open(url, "proovra-idp-step-up", "popup,width=520,height=720");
    setState({
      ...current,
      working: true,
      notice: popup
        ? null
        : "Your browser blocked the sign-in window. Use the link below, then choose “Check again”.",
    });
  }, [state]);

  const checkIdpStatus = useCallback(async () => {
    if (state.kind !== "verifying" || state.method !== "IDP_REAUTH") return;
    const current = state;
    try {
      const json = (await apiFetch(
        `/v1/identity-security/step-up/${encodeURIComponent(current.challengeId)}/status?teamId=${encodeURIComponent(current.teamId ?? "")}`,
      )) as { status: string };
      if (json.status === "APPROVED") {
        await retryWithChallenge(current.challengeId);
        return;
      }
      setState({
        ...current,
        working: false,
        notice:
          json.status === "PENDING"
            ? "Sign-in isn't finished yet. Complete it in the sign-in window, then check again."
            : "Your organization's sign-in didn't confirm it's you. Start again to retry.",
      });
    } catch {
      setState({
        ...current,
        working: false,
        notice: "Couldn't check the sign-in. Try again.",
      });
    }
  }, [state, retryWithChallenge]);

  useEffect(() => {
    if (state.kind !== "verifying" || state.method !== "IDP_REAUTH") return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const data = e.data as { type?: string } | null;
      if (data?.type !== IDP_MESSAGE_TYPE) return;
      void checkIdpStatus();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [state, checkIdpStatus]);


  return useMemo(
    () => ({
      state,
      runStepUpAction,
      cancel,
      closeIdle,
      startChallenge,
      restart,
      verifyAndRetry,
      verifyPasskey,
      startIdpReauth,
      checkIdpStatus,
      openReauthSignIn,
      continueAfterReauth,
      verifyPrimaryPassword,
      signInAgainForReauth,
      retryInitiatorLookup,
    }),
    [
      state,
      runStepUpAction,
      cancel,
      closeIdle,
      startChallenge,
      restart,
      verifyAndRetry,
      verifyPasskey,
      startIdpReauth,
      checkIdpStatus,
      openReauthSignIn,
      continueAfterReauth,
      verifyPrimaryPassword,
      signInAgainForReauth,
      retryInitiatorLookup,
    ],
  );
}

// ---------------------------------------------------------------------------
// StepUpModal
// ---------------------------------------------------------------------------

const PURPOSE_LABEL: Record<string, string> = {
  // OA-23 — renews the platform admin context; authorises no action by itself.
  PLATFORM_ADMIN_REVERIFY: "Verify to continue in platform administration",
  REVIEW_APPROVAL_HIGH_RISK: "Approve this review",
  REVIEWER_OPS_REJECT: "Reject this review",
  REVIEWER_OPS_ESCALATION_RESOLVE: "Resolve this escalation",
  REVIEWER_OPS_BULK: "Perform a bulk reviewer action",
  EVIDENCE_DESTRUCTION_APPROVE: "Approve evidence destruction",
  EVIDENCE_DESTRUCTION_EXECUTE: "Execute evidence destruction",
  GOVERNANCE_POLICY_UPDATE: "Change the workspace governance policy",
  // PHASE 12B CLUSTER 14 — department membership governance.
  DEPARTMENT_MEMBERSHIP_GRANT: "Grant this department membership",
  DEPARTMENT_MEMBERSHIP_REVOKE: "Revoke this department membership",
  // Members audit SEC-03 / ROLE-05 — irreversible deletes and published identity.
  CASE_DELETE: "Delete this case",
  COLLABORATION_TEAM_ARCHIVE: "Archive this Collaboration Team",
  PASSKEY_REGISTER: "Add a passkey or security key",
  PASSKEY_REMOVE: "Remove a passkey or security key",
  ORG_SECURITY_POLICY_UPDATE: "Change the organization security policy",
  WORKSPACE_IDENTITY_UPDATE: "Change the workspace legal contact or logo",
  PUBLIC_VERIFY_PUBLISH: "Show more on the verification page",
  PUBLIC_VERIFY_SUSPEND: "Withdraw the verification page",
  PUBLIC_VERIFY_RESTORE: "Reinstate the verification page",
  // Decision G / OBS-INTAKE-REVEAL-STEPUP — the stepped-up contact reveals.
  EVIDENCE_REQUEST_CONTACT_REVEAL: "Reveal the recipient contact",
  INTAKE_LINK_CONTACT_REVEAL: "Reveal the recipient contact",
  SUBMITTER_CONTACT_REVEAL: "Reveal the submitter contact",
};

export function StepUpModal({
  control,
}: {
  control: ReturnType<typeof useStepUpAction>;
}) {
  const closureCopy = useClosureCopy();
  const {
    state,
    cancel,
    startChallenge,
    restart,
    verifyAndRetry,
    verifyPasskey,
    startIdpReauth,
    checkIdpStatus,
    openReauthSignIn,
    continueAfterReauth,
    verifyPrimaryPassword,
    signInAgainForReauth,
    retryInitiatorLookup,
  } = control;
  const [code, setCode] = useState("");
  // 2026-12-01 — the password typed for a primary reauthentication. Held only
  // in this field's state, sent once in a request body, cleared on every state
  // change; never stored, never logged.
  const [password, setPassword] = useState("");
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const codeRef = useRef<HTMLInputElement | null>(null);
  /**
   * The challenge is started exactly once per entry into `starting`.
   *
   * `startChallenge` closes over `state`, so it changes identity on every
   * render — putting it in the dependency array would re-fire the effect and
   * mint a second challenge, burning the account's rate limit on a modal the
   * operator has not touched. The guard keys on the transition, not the
   * callback.
   */
  const startedRef = useRef(false);

  useEffect(() => {
    if (state.kind === "starting") {
      setCode("");
      if (!startedRef.current) {
        startedRef.current = true;
        void startChallenge();
      }
    } else if (state.kind === "verifying" && isCodeMethod(state.method)) {
      setTimeout(() => codeRef.current?.focus(), 0);
    } else if (state.kind === "verifying" && state.method === "PRIMARY_REAUTH") {
      setTimeout(() => passwordRef.current?.focus(), 0);
    }
    if (state.kind !== "verifying") setPassword("");
    // Re-armed on every exit from `starting`, so "Start again" after a
    // rejected code (failed -> starting) mints exactly one new challenge.
    if (state.kind !== "starting") startedRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.kind]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (state.kind === "idle") return;
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [cancel, state.kind]);

  // F-P1-07 — the trap the header promises: focus moves in on open (unless the
  // code field already took it), Tab stays inside, and focus returns on close.
  // Escape keeps its own handler above.
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef, state.kind !== "idle");

  if (state.kind === "idle") return null;

  const primaryReauth = state.kind === "verifying" && state.method === "PRIMARY_REAUTH";
  const purposeLabel = primaryReauth
    ? "Confirm it's you"
    : state.kind === "starting" || state.kind === "verifying"
      ? state.details.actionTitle ?? PURPOSE_LABEL[state.details.purpose] ?? "Complete sensitive action"
      : state.kind === "reauth_required"
        ? "Sign in again to continue"
        : state.kind === "enrollment_required"
          ? "Set up two-factor authentication to continue"
          : "Step-up required";
  // T-028 — why the server asked, when it said.
  const reasonSentence =
    state.kind === "starting" || state.kind === "verifying"
      ? stepUpReasonSentence(state.details.reason)
      : null;
  const intro = primaryReauth
    ? "Nothing is saved until you confirm. What you entered on this page stays as it is."
    : state.kind === "reauth_required"
      ? "You're still signed in. Nothing happens until you sign in again and choose Continue."
      : state.kind === "enrollment_required"
        ? "Nothing has been changed. What you entered on this page stays as it is."
        : "This action requires an additional step-up confirmation. Nothing happens until you confirm it's you.";

  return (
    <div data-closure-ui={closureCopy.locale}
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={closureCopy.text("Step-up confirmation")}
      data-step-up-modal
      data-step-up-state={state.kind}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.45)",
        zIndex: 1100,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <div
        style={{
          background: "#fff",
          borderRadius: 12,
          maxWidth: 460,
          width: "100%",
          padding: "1.25rem 1.5rem",
          boxShadow: "0 24px 64px rgba(15, 23, 42, 0.3)",
        }}
      >
        <header style={{ marginBottom: 12 }}>
          <strong style={{ fontSize: 15 }}>{purposeLabel}</strong>
          <p
            style={{
              margin: "4px 0 0",
              fontSize: 13,
              color: "#475569",
              lineHeight: 1.5,
            }}
          >
            {intro}
          </p>
          {reasonSentence ? (
            <p data-step-up-reason style={{ margin: "6px 0 0", fontSize: 13, color: "#334155", lineHeight: 1.5 }}>
              {reasonSentence}
            </p>
          ) : null}
        </header>

        {/*
         * PHASE 13 (NEW-058) — THERE IS NO DESTINATION FIELD HERE ANY MORE.
         *
         * This step used to ask the operator to type the number the code
         * should go to, which is the defect in one control: a challenge
         * answered on a handset the caller named proves possession of nothing,
         * so a stolen session supplied its own number and approved its own
         * elevation. The destination now comes from the account's enrolled
         * factor and the step is purely informational.
         */}
        {state.kind === "starting" ? (
          <div data-step-up-form="sending" role="status" aria-live="polite">
            <p style={{ margin: 0, fontSize: 13, color: "#475569" }}>{closureCopy.text("Preparing your verification…")}</p>
            <div style={actionsRow}>
              <button
                type="button"
                onClick={cancel}
                data-step-up-cancel
                style={secondaryButtonStyle}
              >{closureCopy.text("Cancel")}</button>
            </div>
          </div>
        ) : null}

        {/*
         * The one denial that names its own remedy. Without this branch an
         * account with no enrolled factor sees a generic failure on every
         * step-up-gated operation and has no way to discover that enrolling a
         * device is what unblocks it.
         */}
        {state.kind === "enrollment_required" ? (
          <div data-step-up-enrollment-required>
            <p data-step-up-enrollment-reason style={{ margin: 0, fontSize: 13, color: "#475569", lineHeight: 1.5 }}>
              {stepUpEnrollmentSentence(state.reason, state.acceptedFactors)}
            </p>
            <p style={{ margin: "8px 0 0", fontSize: 13, color: "#475569", lineHeight: 1.5 }}>{closureCopy.text("Set one up under")}{" "}
              <a href={stepUpEnrollmentHref()} data-step-up-enroll-link>{closureCopy.text("Settings → Security")}</a>{closureCopy.text("; a link there brings you back here to try again. Lost every factor?")}{" "}
              <a href="/auth/mfa-challenge" data-step-up-recovery-link>{closureCopy.text("Use account recovery")}</a>{closureCopy.text(".")}</p>
            <div style={actionsRow}>
              <button
                type="button"
                onClick={cancel}
                data-step-up-cancel
                style={secondaryButtonStyle}
              >{closureCopy.text("Not now")}</button>
              {/*
               * T-027 — enrolment always offers an actionable path, never
               * only Close: set one up now, then come back to this page.
               */}
              <a
                href={stepUpEnrollmentHref()}
                data-step-up-enroll-now
                style={{ ...primaryButtonStyle, textDecoration: "none", display: "inline-block" }}
              >{closureCopy.text("Set up two-factor")}</a>
            </div>
          </div>
        ) : null}

        {state.kind === "reauth_required" ? (
          <div data-step-up-reauth-required>
            <p data-step-up-reauth-reason style={{ margin: 0, fontSize: 13, color: "#475569", lineHeight: 1.5 }}>
              {reauthRequiredSentence(state.details as { reason?: unknown; windowHours?: unknown } | null)}
            </p>
            <p style={{ margin: "8px 0 0", fontSize: 13, color: "#475569", lineHeight: 1.5 }}>
              {state.signInOpened
                ? closureCopy.text("Finish signing in in the other window, then come back and choose Continue. This page and what you typed stay as they are.")
                : closureCopy.text("Sign in again in a separate window. This page and what you typed stay as they are.")}
            </p>
            {state.notice ? (
              <p role="status" data-step-up-reauth-notice style={noticeStyle}>
                {state.notice}
              </p>
            ) : null}
            {state.signInOpened ? (
              <p style={noticeStyle}>
                <a href={REAUTH_SIGN_IN_HREF} target="_blank" rel="noopener" data-step-up-reauth-link>{closureCopy.text("Open the sign-in page in a new tab")}</a>
              </p>
            ) : null}
            <div style={actionsRow}>
              <button type="button" onClick={cancel} data-step-up-cancel style={secondaryButtonStyle}>{closureCopy.text("Not now")}</button>
              {state.signInOpened ? (
                <button
                  type="button"
                  data-step-up-reauth-continue
                  style={primaryButtonStyle}
                  disabled={state.working}
                  onClick={() => void continueAfterReauth()}
                >
                  {state.working ? closureCopy.text("Checking…") : closureCopy.text("Continue")}
                </button>
              ) : state.initiator.status === "failed" ? (
                <button
                  type="button"
                  data-step-up-reauth-identity-retry
                  style={primaryButtonStyle}
                  onClick={retryInitiatorLookup}
                >{closureCopy.text("Retry")}</button>
              ) : (
                <button
                  type="button"
                  data-step-up-reauth-sign-in
                  style={primaryButtonStyle}
                  disabled={state.initiator.status !== "known"}
                  onClick={openReauthSignIn}
                >
                  {state.initiator.status === "known" ? closureCopy.text("Sign in again") : closureCopy.text("Checking your account…")}
                </button>
              )}
            </div>
            {!state.signInOpened && state.initiator.status === "failed" ? (
              <p role="status" data-step-up-reauth-identity-failed style={noticeStyle}>
                {INITIATOR_UNKNOWN_NOTICE}
              </p>
            ) : null}
          </div>
        ) : null}

        {state.kind === "verifying" && state.method === "PRIMARY_REAUTH" ? (
          <form
            data-step-up-form="primary-reauth"
            onSubmit={(e) => {
              e.preventDefault();
              if (password.length > 0) void verifyPrimaryPassword(password);
            }}
          >
            {state.reauthMethods.includes("password") ? (
              <>
                <label
                  htmlFor="step-up-password"
                  style={{ display: "block", fontSize: 12, color: "#475569", marginBottom: 4 }}
                >{closureCopy.text("Your password")}</label>
                <input
                  id="step-up-password"
                  ref={passwordRef}
                  data-step-up-password-input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  style={inputStyle}
                />
              </>
            ) : (
              <p data-step-up-reauth-no-password style={{ margin: 0, fontSize: 13, color: "#475569", lineHeight: 1.5 }}>{closureCopy.text("Sign in again (with Google, Apple or your email) in a separate window. You stay signed in here.")}</p>
            )}
            {state.initiator?.status === "failed" ? (
              <p role="status" data-step-up-reauth-identity-failed style={noticeStyle}>
                {INITIATOR_UNKNOWN_NOTICE}{" "}
                <button
                  type="button"
                  data-step-up-reauth-identity-retry
                  onClick={retryInitiatorLookup}
                  style={switchButtonStyle}
                >{closureCopy.text("Retry")}</button>
              </p>
            ) : (
              <p style={noticeStyle}>
                <button
                  type="button"
                  data-step-up-reauth-sign-in-instead
                  onClick={signInAgainForReauth}
                  disabled={state.initiator?.status !== "known"}
                  style={switchButtonStyle}
                >
                  {state.initiator?.status !== "known"
                    ? closureCopy.text("Checking your account…")
                    : state.reauthMethods.includes("password")
                      ? closureCopy.text("Sign in again instead")
                      : closureCopy.text("Sign in again")}
                </button>
              </p>
            )}
            <div style={actionsRow}>
              <button type="button" onClick={cancel} data-step-up-cancel style={secondaryButtonStyle}>{closureCopy.text("Cancel")}</button>
              {state.reauthMethods.includes("password") ? (
                <button
                  type="submit"
                  data-step-up-password-confirm
                  style={primaryButtonStyle}
                  disabled={password.length === 0 || state.working}
                >
                  {state.working ? closureCopy.text("Checking…") : closureCopy.text("Confirm")}
                </button>
              ) : null}
            </div>
          </form>
        ) : null}

        {state.kind === "verifying" && state.method === "PASSKEY" ? (
          <div data-step-up-form="passkey">
            <p style={{ margin: 0, fontSize: 13, color: "#475569" }}>{closureCopy.text("Use your passkey or security key to confirm it's you.")}</p>
            {state.notice ? (
              <p role="status" data-step-up-switch-notice style={noticeStyle}>
                {state.notice}
              </p>
            ) : null}
            <MethodSwitches state={state} onSwitch={(m) => void startChallenge(m)} />
            <div style={actionsRow}>
              <button type="button" onClick={cancel} data-step-up-cancel style={secondaryButtonStyle}>{closureCopy.text("Cancel")}</button>
              <button
                type="button"
                data-step-up-passkey
                style={primaryButtonStyle}
                disabled={state.working}
                onClick={() => void verifyPasskey()}
              >
                {state.working ? closureCopy.text("Waiting for your passkey…") : closureCopy.text("Use passkey")}
              </button>
            </div>
          </div>
        ) : null}

        {state.kind === "verifying" && state.method === "IDP_REAUTH" ? (
          <div data-step-up-form="idp">
            <p style={{ margin: 0, fontSize: 13, color: "#475569" }}>{closureCopy.text("Sign in again with your organization to confirm it's you. A sign-in window will open.")}</p>
            {state.notice ? (
              <p role="status" data-step-up-switch-notice style={noticeStyle}>
                {state.notice}
              </p>
            ) : null}
            {state.working && state.handoffUrl ? (
              <p style={noticeStyle}>
                <a href={state.handoffUrl} target="_blank" rel="noopener" data-step-up-idp-link>{closureCopy.text("Open your organization's sign-in")}</a>
              </p>
            ) : null}
            <MethodSwitches state={state} onSwitch={(m) => void startChallenge(m)} />
            <div style={actionsRow}>
              <button type="button" onClick={cancel} data-step-up-cancel style={secondaryButtonStyle}>{closureCopy.text("Cancel")}</button>
              {state.working ? (
                <button
                  type="button"
                  data-step-up-idp-check
                  style={primaryButtonStyle}
                  onClick={() => void checkIdpStatus()}
                >{closureCopy.text("Check again")}</button>
              ) : (
                <button
                  type="button"
                  data-step-up-idp-start
                  style={primaryButtonStyle}
                  onClick={startIdpReauth}
                >{closureCopy.text("Continue to sign-in")}</button>
              )}
            </div>
          </div>
        ) : null}

        {state.kind === "verifying" && isCodeMethod(state.method) ? (
          <form
            data-step-up-form="code"
            onSubmit={(e) => {
              e.preventDefault();
              if (code.trim().length > 0) void verifyAndRetry(code.trim());
            }}
          >
            <label
              htmlFor="step-up-code"
              style={{
                display: "block",
                fontSize: 12,
                color: "#475569",
                marginBottom: 4,
              }}
            >
              {state.method === "TOTP"
                ? closureCopy.text("Code from your authenticator app")
                : state.destinationMask
                  ? closureCopy.text(`Verification code (sent to ${state.destinationMask})`)
                  : closureCopy.text("Verification code (sent to your verified phone)")}
            </label>
            <input
              id="step-up-code"
              ref={codeRef}
              data-step-up-code-input
              data-step-up-method={state.method}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              style={inputStyle}
            />
            {/*
             * PV-STEPUP-001 — both factor kinds satisfy step-up, so the
             * operator can answer with whichever is at hand. A switch that
             * the account cannot make (nothing enrolled of that kind) keeps
             * the current challenge and says why.
             */}
            {state.notice ? (
              <p
                role="status"
                data-step-up-switch-notice
                style={{ margin: "8px 0 0", fontSize: 12, color: "#475569" }}
              >
                {state.notice}
              </p>
            ) : null}
            <MethodSwitches state={state} onSwitch={(m) => void startChallenge(m)} />
            <div style={actionsRow}>
              <button
                type="button"
                onClick={cancel}
                data-step-up-cancel
                style={secondaryButtonStyle}
              >{closureCopy.text("Cancel")}</button>
              <button
                type="submit"
                data-step-up-verify
                style={primaryButtonStyle}
                disabled={code.trim().length === 0}
              >{closureCopy.text("Confirm")}</button>
            </div>
          </form>
        ) : null}

        {state.kind === "retrying" ? (
          <p data-step-up-retrying style={{ fontSize: 13, color: "#475569" }}>{closureCopy.text("Confirmed — retrying the original action…")}</p>
        ) : null}

        {state.kind === "failed" ? (
          <div data-step-up-failed role="alert">
            <p
              style={{
                fontSize: 13,
                color: "#991b1b",
                margin: "0 0 12px",
              }}
            >
              {state.reason}
            </p>
            <div style={actionsRow}>
              <button
                type="button"
                onClick={cancel}
                data-step-up-cancel
                style={state.restart ? secondaryButtonStyle : primaryButtonStyle}
              >{closureCopy.text("Close")}</button>
              {state.restart ? (
                <button
                  type="button"
                  onClick={restart}
                  data-step-up-restart
                  style={primaryButtonStyle}
                >{closureCopy.text("Start again")}</button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function isCodeMethod(method: StepUpMethod): boolean {
  return method === "TOTP" || method === "SMS" || method === "WHATSAPP";
}

/**
 * "Use another method" — only the kinds the server says this person may use
 * here (policy-narrowed, strongest first). Before the ladder the switch was a
 * fixed TOTP <-> SMS toggle; an account the server reports nothing else for
 * gets the toggle it had, so older responses keep working.
 */
function MethodSwitches({
  state,
  onSwitch,
}: {
  state: { method: StepUpMethod; availableMethods: StepUpMethod[] };
  onSwitch: (method: StepUpMethod) => void;
}) {
  const closureCopy = useClosureCopy();
  const others =
    state.availableMethods.length > 0
      ? state.availableMethods.filter((m) => m !== state.method && m !== "WHATSAPP")
      : ([state.method === "TOTP" ? "SMS" : "TOTP"] as StepUpMethod[]);
  if (others.length === 0) return null;
  return (
    <div data-closure-ui={closureCopy.locale} style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
      {others.map((m) => (
        <button
          key={m}
          type="button"
          data-step-up-switch
          data-step-up-switch-to={m}
          onClick={() => onSwitch(m)}
          style={switchButtonStyle}
        >
          {closureCopy.text(METHOD_SWITCH_LABEL[m])}
        </button>
      ))}
    </div>
  );
}

const noticeStyle = { margin: "8px 0 0", fontSize: 12, color: "#475569" } as const;

const inputStyle = {
  width: "100%",
  padding: "8px 10px",
  fontSize: 14,
  border: "1px solid #cbd5e1",
  borderRadius: 6,
} as const;

const actionsRow = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
  marginTop: 12,
} as const;

const primaryButtonStyle = {
  padding: "8px 14px",
  fontSize: 13,
  fontWeight: 600,
  color: "var(--btn-primary-color)",
  background: "var(--btn-primary-bg)",
  border: 0,
  borderRadius: 6,
  cursor: "pointer",
} as const;

const switchButtonStyle = {
  marginTop: 8,
  padding: 0,
  fontSize: 12,
  color: "#1d4ed8",
  background: "none",
  border: 0,
  textDecoration: "underline",
  cursor: "pointer",
} as const;

const secondaryButtonStyle = {
  padding: "8px 14px",
  fontSize: 13,
  fontWeight: 600,
  color: "#0f172a",
  background: "#f1f5f9",
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  cursor: "pointer",
} as const;

/**
 * Convenience wrapper that takes children + the control, useful when
 * a page wants to host the modal centrally.
 */
export function StepUpModalProvider({
  control,
  children,
}: {
  control: ReturnType<typeof useStepUpAction>;
  children: ReactNode;
}) {
  return (
    <>
      {children}
      <StepUpModal control={control} />
    </>
  );
}
