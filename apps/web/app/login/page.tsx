"use client";
import { useAccountCopy } from "../../lib/account-copy/use-account-copy";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import {
  fieldErrorsFromApiError,
  hasFieldErrors,
  type FieldErrorMap,
} from "../../lib/feedback/fieldErrors";
import { PasswordVisibilityToggle } from "../../components/auth/PasswordVisibilityToggle";

import {
  Fragment,
  Suspense,
  FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useToast } from "../../components/ui";
import { useAuth, useLocale } from "../providers";
import { apiBaseUrl, apiFetch, isApiResponseError } from "../../lib/api";
import { authLogger } from "../../lib/auth-logger";
import { fetchSocialSignInNonce, loadAppleIdentity, loadGoogleIdentity } from "../../lib/oauth";
import { useSocialNoncePrefetch } from "../../lib/useSocialNoncePrefetch";
import { MarketingHeader } from "../../components/marketing/MarketingHeader";
import { ForgotPasswordModal } from "../../components/marketing/ForgotPasswordModal";
import { ssoSignInFailureMessage } from "../../lib/identity/ssoSignIn";
import { DEFAULT_RETURN_PATH, safeReturnPath } from "../../lib/navigation/safe-return-path";
import { currentClientChannel, withClientChannel } from "../../lib/registration-channel";

const DEBUG_AUTH = process.env.NEXT_PUBLIC_DEBUG_AUTH === "1";

type GoogleCredentialResponse = { credential?: string };

type GoogleAccountsId = {
  initialize: (options: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    cancel_on_tap_outside?: boolean;
    nonce?: string;
  }) => void;
  renderButton?: (
    parent: HTMLElement,
    options: {
      type?: "standard" | "icon";
      theme?: "outline" | "filled_blue" | "filled_black";
      size?: "large" | "medium" | "small";
      text?: "signin_with" | "signup_with" | "continue_with" | "signin";
      shape?: "rectangular" | "pill" | "circle" | "square";
      logo_alignment?: "left" | "center";
      width?: number;
      locale?: string;
    }
  ) => void;
};

type GoogleGlobal = Window & {
  google?: { accounts?: { id?: GoogleAccountsId } };
};

type AppleSignInResponse = { authorization?: { code?: string; id_token?: string } };

type AppleAuth = {
  init: (options: { clientId: string; scope: string; redirectURI: string; usePopup: boolean; nonce?: string }) => void;
  signIn: () => Promise<AppleSignInResponse>;
};

type AppleGlobal = Window & {
  AppleID?: { auth?: AppleAuth };
};

function EmailIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Zm0 4.236-8 4.8-8-4.8V6l8 4.8L20 6v2.236Z"
      />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M17 9h-1V7a4 4 0 0 0-8 0v2H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2Zm-7-2a2 2 0 0 1 4 0v2h-4V7Zm3 10.73V19h-2v-1.27a2 2 0 1 1 2 0Z"
      />
    </svg>
  );
}

function AppleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M16.365 1.43c0 1.14-.465 2.18-1.22 2.93-.77.77-1.94 1.37-3.03 1.27-.14-1.1.42-2.26 1.19-3.03.8-.8 2.05-1.36 3.06-1.17zM20.6 17.13c-.55 1.27-.81 1.84-1.51 2.93-.97 1.54-2.34 3.46-4.04 3.48-1.52.02-1.91-.99-3.97-.98-2.06.01-2.49.99-4 .97-1.7-.02-3-1.75-3.97-3.29-2.71-4.33-3-9.42-1.32-12.01 1.19-1.85 3.07-2.94 4.84-2.94 1.81 0 2.95 1 3.97 1 1 0 2.57-1.23 4.33-1.05.74.03 2.82.3 4.16 2.27-.11.07-2.49 1.46-2.46 4.35.03 3.45 3.03 4.6 3.07 4.61z"
      />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M12 2l7 3v6c0 5.25-3.438 10.125-7 11-3.562-.875-7-5.75-7-11V5l7-3Zm0 2.18L7 6.32V11c0 4.164 2.61 8.11 5 8.95 2.39-.84 5-4.786 5-8.95V6.32l-5-2.14Z"
      />
    </svg>
  );
}

/*
 * AUD-0024 — every sentence on this page comes from the shared dictionary.
 *
 * A sentence that carries a value or a link is ONE dictionary entry with
 * `{name}` placeholders, never English fragments glued around it: German puts
 * the verb last, Turkish puts the possessive on the noun, Arabic reads the
 * other way, and only the whole sentence lets each language choose its order.
 */
function fillCopy(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
}

/** Same placeholders, filled with elements (the brand mark, the legal links). */
function renderCopy(template: string, parts: Record<string, ReactNode>): ReactNode[] {
  return template
    .split(/(\{\w+\})/)
    .filter((piece) => piece !== "")
    .map((piece, i) => {
      const name = /^\{(\w+)\}$/.exec(piece)?.[1];
      return name && name in parts ? <Fragment key={i}>{parts[name]}</Fragment> : piece;
    });
}

// The acceptance requirement is DERIVED from the canonical legal corpus in
// `@proovra/shared/legal`, not restated here. This page used to carry its own
// copy of the three dates; so did login and verify-email and the API. All four
// said 2026-04-06 while the documents said 2026-06-23 / 2026-06-26, so a user
// was recorded as accepting a revision of the Terms that was not the one on
// screen.

/**
 * PHASE 12 — POINT 7 (final pass): an ACCESSIBLE shell, not `null`.
 *
 * `fallback={null}` meant the server-visible body of the sign-in page was
 * empty. When the strict CSP stopped hydration, the page was not "degraded" —
 * it was a blank white screen with no heading, no status and nothing for a
 * screen reader to announce, and no way for anyone to tell a broken deploy
 * from a slow one.
 *
 * The shell below is what a user sees before `useSearchParams` resolves: the
 * product name, a bounded status line with live-region semantics, and stable
 * layout so the real form does not shift the page when it arrives. It contains
 * NO inputs and no buttons — a control that cannot work yet is worse than no
 * control — and no secrets or client state.
 */
function LoginShell() {
  const accountCopy = useAccountCopy();
  const { t } = useLocale();
  return (
    <main data-german-flow={accountCopy.locale === "de" ? "de" : undefined}
      style={{
        minHeight: "60vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "12px",
        padding: "48px 24px",
      }}
    >
      <h1 style={{ fontSize: "22px", fontWeight: 700, margin: 0 }}>
        {accountCopy.text(t("loginShellTitle"))}
      </h1>
      <p role="status" aria-live="polite" style={{ margin: 0, opacity: 0.75 }}>
        {accountCopy.text(t("loginShellPreparing"))}
      </p>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<LoginShell />}>
      <LoginPageContent />
    </Suspense>
  );
}

function LoginPageContent() {
  const accountCopy = useAccountCopy();
  const { t, locale } = useLocale();
  const { setToken } = useAuth();
  const { addToast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  // F-26g — validated once, here: every use below (router, SSO redirectAfter,
  // OAuth callback storage, MFA hand-off, verification resend) reads this.
  const nextUrl = safeReturnPath(searchParams.get("next") || searchParams.get("returnUrl"));

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [appleReady, setAppleReady] = useState(false);
  // F-P1-05 — the Apple nonce is in hand before the click, so the popup opens
  // inside the click (useSocialNoncePrefetch).
  const appleNonce = useSocialNoncePrefetch("apple", appleReady);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  /*
   * Visibility is UI-only state and lives here, beside the value it reveals.
   * The toggle component owns nothing — see components/auth/
   * PasswordVisibilityToggle.tsx. Hidden is the default and every retry
   * leaves it exactly where the person put it.
   */
  const [showPassword, setShowPassword] = useState(false);
  /*
   * Which INPUT the failure belongs to, when the server or the client can say.
   * The banner above the form says what happened; this says where, so a
   * rejected email address is marked at the email box instead of being
   * summarised as "please review your input".
   */
  const [fieldErrors, setFieldErrors] = useState<FieldErrorMap>({});
  // EV5 — when the backend returns EMAIL_NOT_VERIFIED we surface a
  // distinct "verify your email" panel with a Resend affordance instead
  // of a flat error string. The flag clears on any retry.
  const [needsVerification, setNeedsVerification] = useState(false);
  const [verifyResendBusy, setVerifyResendBusy] = useState(false);
  const [verifyResendStatus, setVerifyResendStatus] = useState<string | null>(null);

  // FP3 — forgot-password modal lives inside the login page. The
  // standalone /forgot-password route now redirects to /login?forgot=1
  // so deep links open the modal directly.
  const [forgotOpen, setForgotOpen] = useState(false);
  const forgotTriggerRef = useRef<HTMLButtonElement | null>(null);

  const isMountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const googleInitOnceRef = useRef(false);
  const googleBtnWrapRef = useRef<HTMLDivElement | null>(null);
  const googleBtnHostRef = useRef<HTMLDivElement | null>(null);
  const nextUrlRef = useRef(nextUrl);

  const ui = useMemo(() => {
    const cardShadow = "0 26px 70px rgba(2, 9, 22, 0.16)";
    const border = "1px solid rgba(79, 112, 107, 0.18)";
    const socialMaxW = 360;
    const inputShadow = "0 12px 28px rgba(6, 16, 22, 0.08)";
    return { cardShadow, border, socialMaxW, inputShadow };
  }, []);

  useEffect(() => {
    nextUrlRef.current = nextUrl;
  }, [nextUrl]);

  // IDENT-020 — the way in for a person whose organization signs in with SSO.
  const startSingleSignOn = async () => {
    setError(null);
    if (!email.trim()) {
      setError(t("loginErrorSsoEmailFirst"));
      return;
    }
    try {
      const found = (await apiFetch(
        "/v1/auth/sso/discover",
        { method: "POST", body: JSON.stringify({ email: email.trim() }) },
        { auth: false },
      )) as { sso?: boolean; loginPath?: string };
      if (!found?.sso || !found.loginPath) {
        setError(t("loginErrorSsoNotSetUp"));
        return;
      }
      const next = safeReturnPath(nextUrlRef.current);
      window.location.assign(
        // OA-02 — a first SSO sign-in can create the account; the attempt says
        // where it started (web, or the extension's connect flow).
        `${apiBaseUrl()}${found.loginPath}?redirectAfter=${encodeURIComponent(next)}&clientChannel=${currentClientChannel()}`,
      );
    } catch (err) {
      setError(toSafeUserError(err, { message: t("loginErrorSsoStartFailed") }).message);
    }
  };

  // IDENT-003 — a failed SSO sign-in arrives here with a reason.
  useEffect(() => {
    const failure = ssoSignInFailureMessage(searchParams);
    if (failure) setError(failure);
  }, [searchParams]);

  // FP3 — auto-open the forgot-password modal when the URL carries
  // `?forgot=1` (the /forgot-password redirect target). On open we
  // strip the param via router.replace so a refresh doesn't keep
  // reopening the modal after the user has already dismissed it.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (searchParams.get("forgot") === "1") {
      setForgotOpen(true);
      const url = new URL(window.location.href);
      url.searchParams.delete("forgot");
      router.replace(url.pathname + (url.search ? url.search : ""));
    }
  }, [searchParams, router]);

  const logDebug = (msg: string) => {
    if (DEBUG_AUTH) console.info(`[Auth] ${msg}`);
  };

  const setReturnUrl = (url: string) => {
    try {
      sessionStorage.setItem("proovra-return-url", url);
    } catch {
      // ignore
    }
  };

  const handleAuth = async (
    path: string,
    idToken?: string,
    code?: string,
    extraBody?: Record<string, unknown>
  ) => {
    if (!isMountedRef.current) return;
    if (inFlightRef.current) return;

    const currentNextUrl = safeReturnPath(nextUrlRef.current);

    const provider = path.includes("google")
      ? "google"
      : path.includes("apple")
        ? "apple"
        : path.includes("guest")
          ? "guest"
          : "email";

    inFlightRef.current = true;
    setBusy(true);
    setError(null);
    setFieldErrors({});
    setStatus(
      t(
        provider === "google"
          ? "loginStatusSigningInGoogle"
          : provider === "apple"
            ? "loginStatusSigningInApple"
            : provider === "guest"
              ? "loginStatusSigningInGuest"
              : "loginStatusSigningInEmail",
      ),
    );

    // Guest JWT (if any) lives in memory only — the auth context holds it
    // for the lifetime of this tab and never persists it to storage.
    const { readApiToken } = await import("../../lib/api");
    const guestToken = readApiToken();

    authLogger.logTokenExchangeStart(provider, path);

    try {
      setReturnUrl(currentNextUrl);

      // OA-02 — a first Google/Apple sign-in creates an account; the body says
      // where (web, or the extension's connect flow). Attribution only.
      const payload = withClientChannel(extraBody ?? (idToken ? { idToken } : code ? { code } : {}));
      authLogger.log(
        "TOKEN_EXCHANGE",
        "request_payload",
        { endpoint: path, has_idToken: !!idToken, has_code: !!code },
        provider
      );

      const data = await apiFetch(
        path,
        { method: "POST", body: JSON.stringify(payload) },
        { auth: false }
      );
      authLogger.logTokenExchangeSuccess(provider, data);

      if (!isMountedRef.current) return;

      // R8.1.2 — login-time MFA challenge. When the backend reports
      // `mfaRequired: true` it has ALREADY set the short-lived
      // `proovra_mfa_pending` HTTP-only cookie. The session cookie is
      // NOT yet set. We bounce the operator to the canonical
      // /auth/mfa-challenge page; the pending cookie travels along
      // because apiFetch + the page request both send credentials.
      // The pending token is ALSO available in `data.mfaPendingToken`
      // for non-cookie clients (mobile) — for web we deliberately
      // ignore that field so the secret never enters page memory
      // outside the cookie. No localStorage persistence is performed.
      if (data?.mfaRequired === true) {
        authLogger.log(
          "AUTH_MFA_REQUIRED",
          "challenge_issued",
          { provider, path },
          provider,
        );
        const next = encodeURIComponent(currentNextUrl);
        router.replace(`/auth/mfa-challenge?next=${next}`);
        return;
      }

      if (!data?.token) {
        throw new Error("Authentication failed: missing token");
      }

      setToken(data.token);

      const me = await apiFetch("/v1/auth/me", { method: "GET" });
      authLogger.logSessionValidation("/v1/auth/me", me);

      if (!me?.user && !data.token) {
        throw new Error("Session not confirmed");
      }

      if (guestToken) {
        try {
          await apiFetch("/v1/evidence/claim", {
            method: "POST",
            body: JSON.stringify({ guestToken }),
          });
        } catch {
          // ignore
        }
      }

      router.replace(currentNextUrl);
    } catch (err) {
      if (!isMountedRef.current) return;

      // IDENT-007 — the sign-in succeeded and the organization requires a
      // factor this account does not have yet. The API has set the enrolment
      // cookie, so the next step is the guided setup, not an error.
      if ((err as { code?: string }).code === "MFA_ENROLLMENT_REQUIRED") {
        router.replace(`/auth/mfa-challenge?enroll=1&next=${encodeURIComponent(currentNextUrl)}`);
        return;
      }

      const msg = toSafeUserError(err, { message: t("loginErrorFailed") }).message;
      const requestId = isApiResponseError(err) ? err.requestId : undefined;
      const errCode = isApiResponseError(err) ? err.code : undefined;

      authLogger.log("AUTH_SESSION_FAILED", "error", { message: msg, requestId }, provider);
      authLogger.logTokenExchangeError(provider, msg);

      // EV5 — backend signals an unverified email with a structured
      // 403 + EMAIL_NOT_VERIFIED code. Flip to the dedicated verify
      // panel instead of a flat error string so the operator can
      // resend the link without leaving the page.
      if (provider === "email" && errCode === "EMAIL_NOT_VERIFIED") {
        setNeedsVerification(true);
        setVerifyResendStatus(null);
        setError(null);
        setStatus(null);
        return;
      }

      /*
       * FIELD-LEVEL PLACEMENT.
       *
       * The API's validation envelope names the input it rejected in a bounded
       * `fields[]` array. Only `email` and `password` are declared here, so a
       * schema key this form does not render can never become visible copy.
       *
       * A credential failure is deliberately NOT placed on a field. The server
       * answers an unknown address and a wrong password identically so the
       * form cannot be used to discover who has an account, and marking one of
       * the two boxes would undo that in the UI.
       */
      setFieldErrors(
        fieldErrorsFromApiError(err, ["email", "password"], {
          email: t("loginErrorEmailInvalid"),
        }),
      );

      /*
       * The provider prefix answers "which button failed" for Google and
       * Apple, where more than one sign-in path can be in flight. For
       * email/password there is only one, and "Email sign-in failed: Email or
       * password is incorrect" says it twice.
       */
      const providerLabel =
        provider === "guest" || provider === "email"
          ? ""
          : provider.charAt(0).toUpperCase() + provider.slice(1);
      // B1-F-004 — "sign in to your existing account" is guidance, not a
      // provider failure: shown in its own words, without the prefix.
      const displayMsg = providerLabel && errCode !== "EXISTING_ACCOUNT_SIGN_IN_REQUIRED"
        ? fillCopy(t("loginProviderFailed"), { provider: providerLabel, message: msg })
        : msg;

      setError(displayMsg);
      setStatus(t("loginStatusFailed"));
      // Request id goes to a copyable support reference — never inline.
      addToast(accountCopy.text(displayMsg), "error", 6000, requestId ? { supportReference: requestId } : undefined);
    } finally {
      if (isMountedRef.current) setBusy(false);
      inFlightRef.current = false;
    }
  };

  const renderGoogleButton = () => {
    const host = googleBtnHostRef.current;
    const wrap = googleBtnWrapRef.current;
    if (!host || !wrap) return;

    const google = (window as GoogleGlobal).google;
    const id = google?.accounts?.id;
    if (!id?.renderButton) return;

    const width = Math.min(ui.socialMaxW, host.getBoundingClientRect().width || ui.socialMaxW);

    wrap.innerHTML = "";
    id.renderButton(wrap, {
      type: "standard",
      theme: "outline",
      size: "large",
      text: "continue_with",
      shape: "pill",
      logo_alignment: "left",
      width: Math.round(width),
      // Google draws its own label; it follows the page's language.
      locale,
    });
  };

  // The provider SDKs are initialised ONCE per mount; their callbacks live for
  // the lifetime of the page. Reading these two through refs (the convention
  // already used for nextUrl / acceptLegal above) means the callbacks always
  // invoke the CURRENT implementation without the init effect re-subscribing —
  // re-initialising the Google/Apple SDKs on every render would be a real
  // regression, and a stale closure here would sign the user in with old form
  // state.
  const handleAuthRef = useRef(handleAuth);
  handleAuthRef.current = handleAuth;
  const renderGoogleButtonRef = useRef(renderGoogleButton);
  renderGoogleButtonRef.current = renderGoogleButton;

  // A language chosen after the button was drawn redraws it in that language.
  // The SDK is not re-initialised; renderGoogleButton is a no-op until it loads.
  const renderedLocaleRef = useRef(locale);
  useEffect(() => {
    if (renderedLocaleRef.current === locale) return;
    renderedLocaleRef.current = locale;
    renderGoogleButtonRef.current();
  }, [locale]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    isMountedRef.current = true;

    loadGoogleIdentity()
      .then(() => {
        const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "";
        if (!clientId) return;

        const google = (window as GoogleGlobal).google;
        const id = google?.accounts?.id;
        if (!id?.initialize) return;

        // PRO-034 — every Google attempt carries a nonce the API issued, and the
        // API accepts the resulting token once. After an attempt (whatever its
        // outcome) the button is armed again with a fresh nonce.
        const armGoogle = async (): Promise<void> => {
          const nonce = await fetchSocialSignInNonce("google");
          if (!isMountedRef.current) return;
          id.initialize({
            client_id: clientId,
            cancel_on_tap_outside: true,
            nonce,
            callback: (response: GoogleCredentialResponse) => {
              const idToken = response.credential;
              if (!idToken) {
                setError(t("loginErrorGoogleFailed"));
                void armGoogle().catch(() => undefined);
                return;
              }
              void handleAuthRef.current("/v1/auth/google", idToken).finally(() => {
                void armGoogle().catch(() => undefined);
              });
            },
          });
          renderGoogleButtonRef.current();
        };
        if (!googleInitOnceRef.current) {
          googleInitOnceRef.current = true;
          void armGoogle().catch(() => undefined);
        }

        renderGoogleButtonRef.current();

        const ro = new ResizeObserver(() => renderGoogleButtonRef.current());
        if (googleBtnHostRef.current) ro.observe(googleBtnHostRef.current);
        return () => ro.disconnect();
      })
      .catch(() => {
        // ignore
      });

    loadAppleIdentity()
      .then(() => {
        const appleClientId = process.env.NEXT_PUBLIC_APPLE_CLIENT_ID ?? "";
        if (!appleClientId) {
          setAppleReady(false);
          return;
        }

        const AppleID = (window as AppleGlobal).AppleID;
        const auth = AppleID?.auth;
        if (!auth?.init) {
          setAppleReady(false);
          return;
        }

        const redirectUri =
          process.env.NEXT_PUBLIC_APPLE_REDIRECT_URI ??
          `${window.location.origin}/auth/callback`;

        auth.init({
          clientId: appleClientId,
          scope: "name email",
          redirectURI: redirectUri,
          usePopup: true,
        });
        setAppleReady(true);
      })
      .catch(() => setAppleReady(false));

    return () => {
      authLogger.log("CLEANUP", "unmount", {});
      isMountedRef.current = false;
    };
  }, [ui.socialMaxW]);

  const startApple = async () => {
    logDebug("Apple click");
    authLogger.log("AUTH_START", "provider=apple", {});
    setReturnUrl(nextUrlRef.current);

    if (busy || inFlightRef.current) return;

    const AppleID = (window as AppleGlobal).AppleID;
    const auth = AppleID?.auth;

    if (!appleReady || !auth?.signIn) {
      const msg = t("loginErrorAppleNotReady");
      setError(msg);
      addToast(accountCopy.text(msg), "error");
      return;
    }

    try {
      // PRO-034 — a fresh API-issued nonce for this attempt, signed into the
      // id_token by Apple; the API accepts that token once. F-P1-05 — taken
      // from the prefetch when one is held, so nothing is awaited before
      // signIn() and the popup opens within the click.
      const nonce = appleNonce.take() ?? (await fetchSocialSignInNonce("apple"));
      auth.init({
        clientId: process.env.NEXT_PUBLIC_APPLE_CLIENT_ID ?? "",
        scope: "name email",
        redirectURI:
          process.env.NEXT_PUBLIC_APPLE_REDIRECT_URI ?? `${window.location.origin}/auth/callback`,
        usePopup: true,
        nonce,
      });
      const response = await auth.signIn();
      const idToken = response.authorization?.id_token;
      const code = response.authorization?.code;

      if (!idToken && !code) {
        const msg = t("loginErrorAppleNoToken");
        setError(msg);
        addToast(accountCopy.text(msg), "error");
        return;
      }

      await handleAuth("/v1/auth/apple", idToken, code);
    } catch (err) {
      const msg = toSafeUserError(err, { message: t("loginErrorAppleFailed") }).message;
      setError(msg);
      addToast(accountCopy.text(msg), "error");
    }
  };

  const onEmailLogin = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFieldErrors({});

    /*
     * Answered here rather than by a round trip, and answered PER FIELD. The
     * form previously said "Please enter email and password" whichever one was
     * missing, and sent a malformed address to the server to be told
     * "review your input" with nothing highlighted.
     *
     * Format only. Whether the address belongs to an account is a question
     * this page must never answer before authentication.
     */
    const pre: FieldErrorMap = {};
    if (!email.trim()) pre.email = t("loginErrorEmailRequired");
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      pre.email = t("loginErrorEmailInvalid");
    }
    if (!password) pre.password = t("loginErrorPasswordRequired");
    if (hasFieldErrors(pre)) {
      setFieldErrors(pre);
      return;
    }

    void handleAuth("/v1/auth/email/login", undefined, undefined, { email, password });
  };

  const SocialHostStyle: CSSProperties = {
    width: "100%",
    maxWidth: ui.socialMaxW,
    margin: "0 auto",
  };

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

        {/* Warm readability overlay — only as much as needed to keep
            the auth card legible against the bright sunrise artwork.
            No heavy black scrim, no dark teal wash. */}
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(255,229,207,0.10)_0%,rgba(255,255,255,0.02)_45%,rgba(33,22,45,0.10)_100%)]" />

        <div className="relative z-10 flex min-h-screen flex-col">
          <MarketingHeader />

          <main data-german-flow={accountCopy.locale === "de" ? "de" : undefined} className="flex flex-1 items-center px-6 pb-14 pt-24 md:px-8 md:pb-20 md:pt-28">
            <div className="mx-auto w-full max-w-7xl">
              <div className="grid gap-10 lg:grid-cols-[0.92fr_0.88fr] lg:items-start">
                {/* Left column is offset down on desktop only so its
                    "Welcome Back" eyebrow lines up with the right
                    card's "Sign in" headline. Same math as Register:
                    card padding (36px) + eyebrow chip (~38px) + mt-4
                    (16px) ≈ 90px from card-top to headline. Mobile
                    keeps zero offset. */}
                <section className="hidden lg:block lg:pt-[88px]">
  <div className="max-w-[900px]">
    <div className="inline-flex items-center gap-2.5 rounded-full border border-[rgba(230,72,128,0.22)] bg-white/70 px-4 py-2 text-[0.74rem] font-semibold uppercase tracking-[0.2em] text-[#21162D] shadow-[0_10px_24px_rgba(33,22,45,0.10)] backdrop-blur-md">
      <span style={{ color: "#E64880" }}>
        <ShieldIcon />
      </span>
      {accountCopy.text(t("loginEyebrow"))}
    </div>

    <h1 className="mt-5 max-w-[760px] text-[2rem] font-medium leading-[0.98] tracking-[-0.045em] text-[#1B1230] md:text-[2.7rem] xl:text-[3.25rem]">
      {accountCopy.text(renderCopy(t("loginHeroTitle"), {
        brand: (
          <span
            style={{
              background: "linear-gradient(90deg,#C92C63 0%,#D63E76 38%,#E14A68 68%,#8B3DE6 100%)",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
              backgroundClip: "text",
              color: "transparent",
            }}
          >{accountCopy.text("PROOVRA")}</span>
        ),
      }))}
    </h1>

    <p className="mt-5 max-w-[760px] text-[1rem] leading-[1.82] tracking-[-0.006em] text-[#4B3B4F]">
      {accountCopy.text(t("loginHeroLead"))}
    </p>

    <div className="mt-6 flex flex-wrap gap-2.5">
      {accountCopy.text((
        ["loginChipWorkspace", "loginChipSecureAccess", "loginChipMaterials"] as const
      ).map((key) => (
        <div
          key={key}
          className="rounded-full border px-3.5 py-2 text-[0.78rem] font-medium text-[#21162D] backdrop-blur-md"
          style={{
            background: "rgba(255,255,255,0.16)",
            borderColor: "rgba(255,255,255,0.32)",
            backdropFilter: "blur(10px)",
            WebkitBackdropFilter: "blur(10px)",
          }}
        >
          <span className="mr-2" style={{ color: "#C92C63" }}>{accountCopy.text("✓")}</span>
          {accountCopy.text(t(key))}
        </div>
      )))}
    </div>
  </div>
</section>

                <section className="mx-auto w-full max-w-[520px]">
                  <div
                    className="auth-card auth-premium relative overflow-hidden rounded-[28px]"
                    style={{
                      boxShadow: "0 28px 80px rgba(59,28,74,0.22)",
                      border: "1px solid rgba(255,255,255,0.45)",
                      background: "rgba(255,255,255,0.74)",
                      backdropFilter: "blur(22px) saturate(1.1)",
                      WebkitBackdropFilter: "blur(22px) saturate(1.1)",
                    }}
                  >
                    {/* Warm corner highlights on the glass surface */}
                    <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_85%_15%,rgba(255,179,107,0.16),transparent_40%)]" />
                    <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_12%_8%,rgba(255,255,255,0.55),transparent_30%)]" />

                    <div className="relative z-10 p-8 lg:p-9">
                      <div className="mb-6">
                        <div
                          className="inline-flex items-center gap-2.5 rounded-full px-4 py-2.5 text-[0.74rem] font-semibold uppercase tracking-[0.18em]"
                          style={{
                            color: "#21162D",
                            background: "rgba(230,72,128,0.08)",
                            border: "1px solid rgba(230,72,128,0.20)",
                          }}
                        >
                          <span style={{ color: "#E64880" }}>
                            <ShieldIcon />
                          </span>
                          {accountCopy.text(t("loginCardEyebrow"))}
                        </div>

                        <h2 className="mt-4 text-[1.9rem] font-semibold tracking-[-0.04em] text-[#1B1230] md:text-[2.15rem]">
                          {accountCopy.text(t("signInTitle"))}
                        </h2>

                        <p className="mt-3 text-[0.96rem] leading-[1.78] text-[#4B3B4F]">
                          {accountCopy.text(t("loginCardLead"))}
                        </p>
                      </div>

                      <div className="auth-actions" style={{ display: "grid", gap: 12 }}>
                        <div ref={googleBtnHostRef} style={SocialHostStyle} aria-label={accountCopy.text(t("signInGoogle"))}>
                          <div
                            ref={googleBtnWrapRef}
                            style={{
                              width: "100%",
                              display: "flex",
                              justifyContent: "center",
                              opacity: busy ? 0.7 : 1,
                              pointerEvents: busy ? "none" : "auto",
                            }}
                          />
                        </div>

                        <div style={SocialHostStyle}>
                          <button
                            type="button"
                            aria-label={accountCopy.text(t("signInApple"))}
                            disabled={busy}
                            onClick={() => void startApple()}
                            className="auth-social-btn"
                            style={{
                              background:
                                "linear-gradient(180deg, #2A1C36 0%, #15101F 100%)",
                              color: "#ffffff",
                              border: "1px solid rgba(33,22,45,0.45)",
                              boxShadow: "0 14px 28px rgba(33,22,45,0.22)",
                            }}
                          >
                            <span className="auth-social-icon" aria-hidden="true">
                              <AppleIcon />
                            </span>
                            {accountCopy.text(t("signInApple"))}
                          </button>
                        </div>

                        <div
                          className="auth-divider"
                          style={{
                            color: "var(--silver-ink)",
                          }}
                        >
                          {accountCopy.text(t("orDivider"))}
                        </div>

                        <form onSubmit={onEmailLogin} style={{ display: "grid", gap: 10 }}>
                          {/* PRO-076: the field is named by a label, not only its placeholder. */}
                          <label htmlFor="login-email" className="app-visually-hidden">
                            {accountCopy.text(t("loginEmailLabel"))}
                          </label>
                          <div className="auth-input-wrap">
                            <span className="auth-input-icon" aria-hidden="true" style={{ color: "var(--silver-ink)" }}>
                              <EmailIcon />
                            </span>
                            <input
                              id="login-email"
                              className="auth-input"
                              placeholder={accountCopy.text(t("loginEmailLabel"))}
                              type="email"
                              autoComplete="email"
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              disabled={busy}
                              aria-invalid={Boolean(fieldErrors.email)}
                              aria-describedby={
                                fieldErrors.email ? "login-email-error" : undefined
                              }
                              style={{
                                background: "rgba(255,255,255,0.84)",
                                border: fieldErrors.email
                                  ? "1px solid rgba(209,67,67,0.55)"
                                  : "1px solid rgba(255,255,255,0.44)",
                                boxShadow: ui.inputShadow,
                                color: "#1B1230",
                              }}
                            />
                          </div>
                          {accountCopy.text(fieldErrors.email ? (
                            <div
                              id="login-email-error"
                              className="error-text"
                              role="alert"
                              style={{ color: "#B42318" }}
                            >
                              {fieldErrors.email}
                            </div>
                          ) : null)}

                          <div style={{ display: "grid", gap: 6 }}>
                            <label htmlFor="login-password" className="app-visually-hidden">
                              {accountCopy.text(t("loginPasswordLabel"))}
                            </label>
                            <div className="auth-input-wrap">
                              <span className="auth-input-icon" aria-hidden="true" style={{ color: "var(--silver-ink)" }}>
                                <LockIcon />
                              </span>
                              {/*
                                * Hidden by default; the toggle swaps the type and
                                * nothing else. The value is untouched, so the caret,
                                * the selection and any password-manager fill all
                                * survive the flip.
                                */}
                              <input
                                id="login-password"
                                className="auth-input auth-input--with-trailing-action"
                                placeholder={accountCopy.text(t("loginPasswordLabel"))}
                                type={showPassword ? "text" : "password"}
                                autoComplete="current-password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                disabled={busy}
                                aria-invalid={Boolean(fieldErrors.password)}
                                aria-describedby={
                                  fieldErrors.password
                                    ? "login-password-error"
                                    : undefined
                                }
                                style={{
                                  background: "rgba(255,255,255,0.84)",
                                  border: fieldErrors.password
                                    ? "1px solid rgba(209,67,67,0.55)"
                                    : "1px solid rgba(255,255,255,0.44)",
                                  boxShadow: ui.inputShadow,
                                  color: "#1B1230",
                                }}
                              />
                              <PasswordVisibilityToggle
                                visible={showPassword}
                                onToggle={() => setShowPassword((v) => !v)}
                                controls="login-password"
                                disabled={busy}
                              />
                            </div>
                            {accountCopy.text(fieldErrors.password ? (
                              <div
                                id="login-password-error"
                                className="error-text"
                                role="alert"
                                style={{ color: "#B42318" }}
                              >
                                {fieldErrors.password}
                              </div>
                            ) : null)}

                            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                              <button
                                type="button"
                                onClick={() => void startSingleSignOn()}
                                className="auth-link"
                                style={{
                                  color: "#D63E76",
                                  fontWeight: 600,
                                  background: "transparent",
                                  border: 0,
                                  padding: 0,
                                  cursor: "pointer",
                                  font: "inherit",
                                }}
                              >
                                {accountCopy.text(t("loginUseSso"))}
                              </button>
                              <button
                                ref={forgotTriggerRef}
                                type="button"
                                onClick={() => setForgotOpen(true)}
                                className="auth-link"
                                style={{
                                  color: "#D63E76",
                                  fontWeight: 600,
                                  background: "transparent",
                                  border: 0,
                                  padding: 0,
                                  cursor: "pointer",
                                  font: "inherit",
                                }}
                              >
                                {accountCopy.text(t("loginForgotPassword"))}
                              </button>
                            </div>
                          </div>

<p data-auth-legal-notice style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: "#4B3B4F" }}>
  {accountCopy.text(renderCopy(t("loginLegalNotice"), {
    terms: (
      <Link href="/legal/terms" className="auth-link" style={{ color: "#D63E76", fontWeight: 600 }}>
        {accountCopy.text(t("loginLegalTerms"))}
      </Link>
    ),
    privacy: (
      <Link href="/legal/privacy" className="auth-link" style={{ color: "#D63E76", fontWeight: 600 }}>
        {accountCopy.text(t("loginLegalPrivacy"))}
      </Link>
    ),
    cookies: (
      <Link href="/legal/cookies" className="auth-link" style={{ color: "#D63E76", fontWeight: 600 }}>
        {accountCopy.text(t("loginLegalCookies"))}
      </Link>
    ),
  }))}
</p>
                          {/*
                            The Auth CTA, not the application primary. Its
                            colours live in ONE place (`.auth-email-cta`,
                            globals.css) and are exactly what this button
                            carried before the global CTA cleanup swept it up
                            with the app's own buttons.
                          */}
                          <button
                            className="auth-social-btn auth-email-cta"
                            type="submit"
                            disabled={busy}
                            aria-busy={busy}
                            data-auth-email-cta="SIGN_IN"
                          >
                            {accountCopy.text(t("loginSubmitEmail"))}
                          </button>
                        </form>

                        {/* EV5 — distinct affordance for unverified accounts.
                            Reads as a calm verification status block, not an
                            error. Resend button hits the same backend
                            endpoint used by /register and /auth/verify-email. */}
                        {needsVerification && (
                          <div
                            role="status"
                            aria-live="polite"
                            style={{
                              background: "rgba(255,255,255,0.62)",
                              border: "1px solid rgba(230,72,128,0.22)",
                              borderRadius: 16,
                              padding: "14px 16px",
                              color: "#1B1230",
                              display: "grid",
                              gap: 10,
                            }}
                          >
                            <div style={{ fontWeight: 600 }}>
                              {accountCopy.text(t("loginVerifyTitle"))}
                            </div>
                            <div style={{ color: "#4B3B4F", fontSize: 14, lineHeight: 1.6 }}>
                              {accountCopy.text(t("loginVerifyBody"))}
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                              <button
                                type="button"
                                disabled={verifyResendBusy || !email}
                                onClick={async () => {
                                  if (verifyResendBusy || !email) return;
                                  setVerifyResendBusy(true);
                                  setVerifyResendStatus(t("loginVerifySending"));
                                  try {
                                    await apiFetch(
                                      "/v1/auth/email/resend-verification",
                                      {
                                        method: "POST",
                                        // F-26f — the link carries where this
                                        // sign-in was going.
                                        body: JSON.stringify({ email, next: nextUrlRef.current }),
                                      },
                                      { auth: false },
                                    );
                                    setVerifyResendStatus(t("loginVerifySent"));
                                  } catch {
                                    setVerifyResendStatus(t("loginVerifyWait"));
                                  } finally {
                                    window.setTimeout(
                                      () => setVerifyResendBusy(false),
                                      60_000,
                                    );
                                  }
                                }}
                                className="auth-social-btn"
                                style={{
                                  background:
                                    verifyResendBusy || !email
                                      ? "var(--accent-050, #f2ecfe)"
                                      : "var(--btn-primary-bg)",
                                  color:
                                    verifyResendBusy || !email ? "var(--silver-ink)" : "#ffffff",
                                  border: "1px solid var(--btn-primary-border)",
                                  boxShadow:
                                    verifyResendBusy || !email
                                      ? "none"
                                      : "var(--btn-primary-shadow)",
                                  fontWeight: 600,
                                  cursor:
                                    verifyResendBusy || !email ? "not-allowed" : "pointer",
                                }}
                              >
                                {accountCopy.text(verifyResendBusy ? t("loginVerifyResendPending") : t("loginVerifyResend"))}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setNeedsVerification(false);
                                  setVerifyResendStatus(null);
                                }}
                                style={{
                                  color: "#D63E76",
                                  fontWeight: 600,
                                  fontSize: 14,
                                  background: "transparent",
                                  border: 0,
                                  padding: 0,
                                  cursor: "pointer",
                                }}
                              >
                                {accountCopy.text(t("loginVerifyUseDifferent"))}
                              </button>
                            </div>
                            {accountCopy.text(verifyResendStatus ? (
                              <div style={{ color: "#4B3B4F", fontSize: 13 }}>
                                {accountCopy.text(verifyResendStatus)}
                              </div>
                            ) : null)}
                          </div>
                        )}

                        {accountCopy.text(error && (
                          <div
                            className="error-text"
                            role="alert"
                            style={{
                              color: "#D14343",
                              background: "rgba(255,255,255,0.62)",
                              border: "1px solid rgba(209,67,67,0.20)",
                              borderRadius: 14,
                              padding: "10px 12px",
                            }}
                          >
                            {accountCopy.text(error)}
                          </div>
                        ))}

                        {accountCopy.text(status && (
                          <div
                            className="auth-status"
                            style={{
                              color: "#4B3B4F",
                              background: "rgba(255,255,255,0.52)",
                              border: "1px solid rgba(230,72,128,0.12)",
                              borderRadius: 14,
                              padding: "10px 12px",
                            }}
                          >
                            {accountCopy.text(status)}
                          </div>
                        ))}

                        {accountCopy.text(DEBUG_AUTH && (
                          <div
                            className="auth-debug-panel"
                            style={{
                              background: "rgba(255,255,255,0.42)",
                              border: "1px solid rgba(79,112,107,0.10)",
                              borderRadius: 16,
                              padding: 12,
                              color: "#4f5f63",
                            }}
                          >
                            <div style={{ fontWeight: 700, marginBottom: 6 }}>{accountCopy.text("Auth Debug")}</div>
                            <div>{accountCopy.text("Apple: ")}{accountCopy.text(appleReady ? "ready" : "missing")}</div>
                            <div>{accountCopy.text("nextUrl: ")}{accountCopy.text(nextUrl)}</div>
                          </div>
                        ))}
                      </div>

                      <div
                        className="auth-switch"
                        style={{
                          marginTop: 18,
                          color: "#4B3B4F",
                        }}
                      >
                        <span>{accountCopy.text(t("loginNoAccount"))} </span>
                        {/* PRO-A1-12 — the intended destination survives the switch to Register. */}
                        <Link href={nextUrl !== DEFAULT_RETURN_PATH ? `/register?next=${encodeURIComponent(nextUrl)}` : "/register"} style={{ color: "#D63E76", fontWeight: 600 }}>
                          {accountCopy.text(t("register"))}
                        </Link>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            </div>
          </main>
        </div>

        {/* FP3 — forgot-password modal mounted at the page root so it
            sits above the auth card backdrop and inherits the warm
            palette regardless of which section the trigger lives in. */}
        <ForgotPasswordModal
          open={forgotOpen}
          onClose={() => setForgotOpen(false)}
        />
      </div>
    </div>
  );
}