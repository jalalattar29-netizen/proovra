"use client";
import { useAccountCopy } from "../../../../lib/account-copy/use-account-copy";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../../providers";
import { useToast } from "../../../../components/ui";
import { authLogger } from "../../../../lib/auth-logger";
import { safeReturnPath } from "../../../../lib/navigation/safe-return-path";
import { withClientChannel } from "../../../../lib/registration-channel";
import {
  clearPendingOAuthLegalAcceptance,
  readPendingOAuthLegalAcceptance,
} from "../../../../lib/legalAcceptance";

type Provider = "apple" | "google";

const DEBUG_AUTH = process.env.NEXT_PUBLIC_DEBUG_AUTH === "1";

/** Prevents duplicate token exchange (React Strict Mode / re-mounts consume OAuth codes) */
const processedTokens = new Set<string>();
let callbackProcessing = false;

function parseHashParams(hash: string) {
  const cleaned = hash.startsWith("#") ? hash.slice(1) : hash;
  const params = new URLSearchParams(cleaned);
  return params;
}

function base64UrlDecode(input: string) {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(
    Math.ceil(input.length / 4) * 4,
    "="
  );
  try {
    return atob(padded);
  } catch {
    return "";
  }
}

const CALLBACK_SECRET_PARAMS = ["code", "id_token", "state"] as const;

/** A1-08 — removes the credential parameters from the URL (query and fragment) in place. */
function stripCallbackSecretsFromUrl() {
  try {
    const url = new URL(window.location.href);
    let changed = false;
    for (const key of CALLBACK_SECRET_PARAMS) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (url.hash) {
      const hash = parseHashParams(url.hash);
      if (CALLBACK_SECRET_PARAMS.some((key) => hash.has(key))) {
        for (const key of CALLBACK_SECRET_PARAMS) hash.delete(key);
        const rest = hash.toString();
        url.hash = rest ? `#${rest}` : "";
        changed = true;
      }
    }
    if (changed) window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  } catch {
    // The exchange does not depend on this.
  }
}

/** Where the sign-in continues afterwards, by the same open-redirect rule as /login (F-26g). */
function continuationPath(pendingReturnUrl: string | null | undefined): string {
  try {
    return safeReturnPath(pendingReturnUrl ?? sessionStorage.getItem("proovra-return-url"));
  } catch {
    return "/home";
  }
}

function inferProviderFromIdToken(idToken: string | null): Provider | null {
  if (!idToken) return null;
  const parts = idToken.split(".");
  if (parts.length < 2) return null;
  const payloadRaw = base64UrlDecode(parts[1]);
  if (!payloadRaw) return null;
  try {
    const payload = JSON.parse(payloadRaw) as { iss?: string };
    if (payload.iss?.includes("appleid.apple.com")) return "apple";
    if (payload.iss?.includes("accounts.google.com")) return "google";
  } catch {
    return null;
  }
  return null;
}

export default function AppleCallbackPage() {
  const accountCopy = useAccountCopy();
  const { setToken } = useAuth();
  const { addToast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [errorTitle, setErrorTitle] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  const exchangedRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (exchangedRef.current) return;
    if (callbackProcessing) return;
    exchangedRef.current = true;
    callbackProcessing = true;

    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = parseHashParams(window.location.hash);
    const idToken = searchParams.get("id_token") ?? hashParams.get("id_token");
    const code = searchParams.get("code") ?? hashParams.get("code");
    const providerRaw =
      searchParams.get("provider") ?? hashParams.get("provider");
    const state = searchParams.get("state") ?? hashParams.get("state");
    const storedState = sessionStorage.getItem("proovra-apple-state");
    const pendingLegal = readPendingOAuthLegalAcceptance();

    // A1-08 — the provider's `code` / `id_token` (and `state`) have been read;
    // they leave the address bar and the history entry now, so they are not
    // kept in history, copied with the URL or sent onward. Replay was already
    // impossible (the nonce is single-use and browser-bound); this removes the
    // residue. `provider` and an OAuth `error` carry no secret and stay.
    stripCallbackSecretsFromUrl();

    authLogger.log("AUTH_CALLBACK_RECEIVED", `provider=${providerRaw ?? "unknown"}`, {
      hasCode: !!code,
      hasIdToken: !!idToken,
      hasState: !!state,
      hasStoredState: !!storedState,
      hasPendingLegal: !!pendingLegal,
    });
    authLogger.logCallbackReceived({
      idToken: !!idToken,
      code: !!code,
      provider: providerRaw,
      state: !!state,
      storedState: !!storedState
    });

    if (DEBUG_AUTH) {
      console.info("[Auth] Callback received:", {
        provider: providerRaw,
        hasCode: !!code,
        hasIdToken: !!idToken,
        hasPendingLegal: !!pendingLegal,
      });
    }

    // Only validate state for Apple (Google uses static state="google")
    if (state && state !== "google" && state !== storedState) { // PRO-A1-15: an unstored state is refused too
      authLogger.logError("callback_state_mismatch", `state=${state}, stored=${storedState}`);
      setError("OAuth state mismatch.");
      addToast(accountCopy.text("OAuth state mismatch. Please try again."), "error");
      callbackProcessing = false;
      return;
    }

    let provider: Provider | null = null;
    if (providerRaw === "apple" || providerRaw === "google") provider = providerRaw;
    if (!provider && state === "google") provider = "google";
    if (!provider) provider = inferProviderFromIdToken(idToken);
    if (!provider) provider = "apple";

    authLogger.log("CALLBACK", "provider_detected", { provider }, provider);

    const oauthError = searchParams.get("error") ?? hashParams.get("error");
    const tokenToSend = idToken ?? code;

    if (tokenToSend && processedTokens.has(tokenToSend)) {
      if (DEBUG_AUTH) console.info("[Auth] Callback already processed for this token, skipping duplicate");
      callbackProcessing = false;
      return;
    }
    if (tokenToSend) processedTokens.add(tokenToSend);

    if (!tokenToSend) {
      if (
        oauthError === "access_denied" ||
        oauthError === "user_cancelled_authorize" ||
        oauthError === "user_cancelled_login"
      ) {
        authLogger.log("CALLBACK", "user_cancelled", { error: oauthError }, provider ?? "unknown");
        setError("Sign-in was cancelled.");
        addToast(accountCopy.text("Sign-in was cancelled."), "info");
      } else {
        authLogger.logError("callback_no_token", "Neither idToken nor code provided");
        setError("We could not finish signing you in. Please try again.");
        
      }
      callbackProcessing = false;
      return;
    }

    const apiBase =
      process.env.NEXT_PUBLIC_API_BASE ??
      (typeof window !== "undefined" &&
      (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
        ? "http://localhost:8081"
        : "https://api.proovra.com");

    const endpoint =
      provider === "google"
        ? `${apiBase}/v1/auth/google`
        : `${apiBase}/v1/auth/apple`;

    // OA-02 — a first Google/Apple sign-in creates an account. The channel the
    // attempt started with travels on its nonce; this is the fallback for an
    // attempt whose nonce carried none. Attribution only.
    const body = withClientChannel(
      idToken
        ? { idToken }
        : code
          ? { code }
          : {},
    );

    authLogger.log("CALLBACK", "request_start", {
      endpoint,
      has_code: !!code,
      has_idToken: !!idToken
    }, provider);

    void (async () => {
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", "x-web-client": "1" },
          body: JSON.stringify(body),
          credentials: "include"
        });

        authLogger.log("CALLBACK", "token_exchange_response", {
          status: res.status,
          ok: res.ok
        }, provider);

        if (!res.ok) {
          const text = await res.text();
          let errMsg = "Sign-in failed";
          let guidanceCode: string | null = null;
          try {
            const errJson = JSON.parse(text) as {
              code?: string;
              message?: string;
              hint?: string;
              error?: { code?: string; message?: string };
            };
            // B-12 — the sign-in succeeded and the organization requires a
            // factor this account does not have yet: the API set the enrolment
            // cookie, so the next step is the guided setup (login/page.tsx).
            if (res.status === 403 && (errJson.code ?? errJson.error?.code) === "MFA_ENROLLMENT_REQUIRED") {
              authLogger.log("AUTH_MFA_REQUIRED", "enrollment_required", { provider }, provider);
              if (!isMountedRef.current) return;
              window.location.replace(
                `/auth/mfa-challenge?enroll=1&next=${encodeURIComponent(continuationPath(pendingLegal?.returnUrl))}`,
              );
              return;
            }
            // B1-F-004 — the address belongs to an existing account: guidance,
            // in the shared words (toSafeUserError reads the code), not "failed".
            const errCode = errJson.code ?? errJson.error?.code;
            if (res.status === 409 && errCode === "EXISTING_ACCOUNT_SIGN_IN_REQUIRED") {
              guidanceCode = errCode;
            }
            errMsg =
              [errJson.message, errJson.hint].filter(Boolean).join(" — ") ||
              errJson.error?.message ||
              errMsg;
          } catch {
            // ignore parse failure
          }
          authLogger.logError("callback_exchange_failed", `${res.status}: ${text}`);
          authLogger.log("AUTH_SESSION_FAILED", "error", { code: "token_exchange", status: res.status, message: errMsg }, provider);
          if (guidanceCode) throw Object.assign(new Error(guidanceCode), { code: guidanceCode });
          throw new Error(errMsg);
        }

        const data = (await res.json()) as { token?: string; mfaRequired?: boolean };
        // B-12 — an account with a second factor gets `mfaRequired` and the
        // short-lived pending cookie, not a session. Continue on the canonical
        // challenge page exactly as /login does (login/page.tsx), carrying the
        // validated return path; the pending token in the body is ignored so the
        // secret never enters page memory outside the cookie.
        if (data.mfaRequired === true) {
          authLogger.log("AUTH_MFA_REQUIRED", "challenge_issued", { provider }, provider);
          if (!isMountedRef.current) return;
          window.location.replace(
            `/auth/mfa-challenge?next=${encodeURIComponent(continuationPath(pendingLegal?.returnUrl))}`,
          );
          return;
        }
        if (!data.token) {
          authLogger.logError("callback_no_token_in_response", "Response missing token");
          throw new Error("Missing access token");
        }

        authLogger.log("CALLBACK", "token_received", {}, provider);

        if (!isMountedRef.current) return;
        setToken(data.token);

        if (pendingLegal?.acceptances?.length) {
          try {
            const legalRes = await fetch(`${apiBase}/v1/users/legal-acceptance`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                authorization: `Bearer ${data.token}`,
                "x-web-client": "1",
              },
              body: JSON.stringify({
                source: pendingLegal.source,
                acceptances: pendingLegal.acceptances,
              }),
              credentials: "include",
            });

            if (legalRes.ok) {
              clearPendingOAuthLegalAcceptance();
            } else {
              authLogger.log("CALLBACK", "legal_acceptance_not_saved", {
                status: legalRes.status,
              }, provider);
            }
          } catch (legalErr) {
            authLogger.logError(
              "callback_legal_acceptance_failed",
              toSafeUserError(legalErr, { message: "unknown error" }).message
            );
          }
        }

        const meRes = await fetch(`${apiBase}/v1/auth/me`, {
          headers: { authorization: `Bearer ${data.token}`, "x-web-client": "1" },
          credentials: "include"
        });

        authLogger.log("CALLBACK", "session_validation", {
          status: meRes.status,
          ok: meRes.ok
        }, provider);

        if (!meRes.ok) {
          authLogger.logError("callback_session_validation_failed", `/me returned ${meRes.status}`);
          throw new Error("Session not confirmed");
        }

        let redirectTo = "/home";

        // F-26g — the same open-redirect rule as /login and /register.
        try {
          if (pendingLegal?.returnUrl) {
            redirectTo = safeReturnPath(pendingLegal.returnUrl);
          } else {
            redirectTo = safeReturnPath(sessionStorage.getItem("proovra-return-url"));
          }
          sessionStorage.removeItem("proovra-return-url");
        } catch {
          // ignore
        }

        const meData = await meRes.json().catch(() => ({}));
        const userId = meData?.user?.id;
        authLogger.log("AUTH_SESSION_SUCCESS", `userId=${userId ?? "unknown"}`, { provider, redirectTo }, provider);
        authLogger.log("CALLBACK", "success", { redirectTo }, provider);

        if (!isMountedRef.current) return;

        const appBase = process.env.NEXT_PUBLIC_APP_BASE ?? "https://app.proovra.com";
        const target = `${appBase}${redirectTo}`;
        authLogger.log("CALLBACK", "redirecting", { target }, provider);

        clearPendingOAuthLegalAcceptance();
        window.location.replace(target);
      } catch (err) {
        const safe = toSafeUserError(err, { message: "Sign-in failed" });
        const msg = safe.message;
        authLogger.logError("callback_error", msg);
        authLogger.log("AUTH_SESSION_FAILED", "error", { code: "callback_error", message: msg }, provider);
        if (!isMountedRef.current) return;
        // B1-F-004 — guidance (sign in to the existing account) is not a failure.
        const guidance = (err as { code?: string } | null)?.code === "EXISTING_ACCOUNT_SIGN_IN_REQUIRED";
        setErrorTitle(guidance ? safe.title : null);
        setError(msg);
        addToast(accountCopy.text(msg), guidance ? "info" : "error", 6000);
      } finally {
        callbackProcessing = false;
      }
    })();

    return () => {
      isMountedRef.current = false;
    };
  }, [accountCopy, setToken, addToast]);

if (error) {
  return (
    <div className="page landing-page">
      <div className="relative min-h-screen overflow-hidden">
        <div className="absolute inset-0">
          <img
            src="/assets/hero/register-logo...png"
            alt={accountCopy.text("")}
            className="h-full w-full object-cover object-center"
          />
        </div>

        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(255,229,207,0.10)_0%,rgba(255,255,255,0.02)_45%,rgba(33,22,45,0.10)_100%)]" />

        <div className="relative z-10 flex min-h-screen items-center justify-center px-6 py-10 md:px-8 md:py-14">
          <div className="w-full max-w-[560px]">
            <div className="auth-card auth-premium relative overflow-hidden bg-white/95 rounded-[30px] border border-[rgba(79,112,107,0.22)] shadow-[0_30px_80px_rgba(0,0,0,0.18)]">

              <div className="relative z-10 p-7 text-center md:p-8">
                <h2 className="text-[1.8rem] font-semibold tracking-[-0.04em] text-[#16282d] md:text-[2rem]">
                  {accountCopy.text(errorTitle ?? "Sign-in failed")}
                </h2>

                <p className="mt-3 text-[0.96rem] leading-[1.78] text-[#5c6a6e]">
                  {accountCopy.text(error)}
                </p>

                <a
                  href="/login"
                  className="mt-6 inline-flex items-center justify-center rounded-full border border-[rgba(179,155,134,0.42)] bg-[linear-gradient(180deg,rgba(62,96,99,0.96)_0%,rgba(24,43,48,0.98)_100%)] px-6 py-3 text-sm font-semibold text-[#eef3f1] shadow-[0_16px_28px_rgba(20,48,52,0.18)] transition duration-300 hover:translate-y-[-1px]"
                >{accountCopy.text("Back to sign in")}</a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

return (
  <div data-german-flow={accountCopy.locale === "de" ? "de" : undefined} className="page landing-page">
    <div className="relative min-h-screen overflow-hidden">
      <div className="absolute inset-0">
        <img
          src="/assets/hero/register-logo...png"
          alt={accountCopy.text("")}
          className="h-full w-full object-cover object-center"
        />
      </div>

      <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(255,229,207,0.10)_0%,rgba(255,255,255,0.02)_45%,rgba(33,22,45,0.10)_100%)]" />

      <div className="relative z-10 flex min-h-screen items-center justify-center px-6 py-10 md:px-8 md:py-14">
        <div className="w-full max-w-[560px]">
          <div className="auth-card auth-premium relative overflow-hidden bg-white/95 rounded-[30px] border border-[rgba(79,112,107,0.22)] shadow-[0_30px_80px_rgba(0,0,0,0.18)]">

            <div className="relative z-10 p-7 text-center md:p-8">
              <div className="text-[0.76rem] font-semibold uppercase tracking-[0.24em] text-[#8d7d6e]">{accountCopy.text("Authentication")}</div>

              <h2 className="mt-3 text-[1.8rem] font-semibold tracking-[-0.04em] text-[#16282d] md:text-[2rem]">{accountCopy.text("Signing you in…")}</h2>

              <p className="mt-3 text-[0.96rem] leading-[1.78] text-[#5c6a6e]">{accountCopy.text("Please wait while we securely complete your sign-in.")}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
);
}