import { useMobileCopy } from "../../src/mobile-copy";
import { useCallback, useEffect, useRef, useState } from "react";
import { View, StyleSheet } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useAuth } from "../../src/auth-context";
import { resendVerification, revokeSessionToken, verifyEmail, verifyEmailSignIn } from "../../src/auth/auth-api";
import { useCompleteLogin } from "../../src/auth/use-auth-flow";
import { theme } from "../../src/theme/theme";
import { ProovraScreen, ProovraCard, ProovraButton, ProovraSection, ProovraLoadingState, ProovraText, ProovraFormField, ProovraInput } from "../../src/ui";
import { takeConsentForRegistration } from "../../src/auth/pending-sign-in-consent";

/**
 * Email verification — reached via the emailed deep link (carries ?token=).
 *
 * The web's states (auth/verify-email/page.tsx): a first verification asks for
 * the account's password (the link alone must not switch on a password someone
 * else chose); the server's verdict on the token (400) is the invalid-or-expired
 * card with an email field to send a fresh link; a throttle (429) or an
 * outage / no connection is NOT a dead link (F-05) — the token was never
 * looked at — and says so, with Try again; a resend lands on "Email sent / Check your inbox"
 * or "Retry needed". The resend is held for a minute after each attempt, as on
 * the web.
 */
type State =
  | "verifying"
  | "password"
  | "success"
  | "switch"
  | "missing-token"
  | "invalid"
  | "rate-limited"
  | "unreachable"
  | "resend-sent"
  | "resend-error";
type Session = Awaited<ReturnType<typeof verifyEmail>>;

/**
 * PRO-113 / MOBILE-01 — a verification link signs in the account it belongs
 * to. On a device already signed in to a DIFFERENT account (or one this screen
 * cannot prove is the same), that is an account switch, and it is asked, never
 * assumed: the link may have been sent by someone else. Switching ends the
 * current account as sign-out does (useCompleteLogin → endSessionReplacedBy);
 * staying revokes the session the link just created.
 */
function needsSwitchQuestion(
  currentToken: string | null,
  currentUserId: string | null,
  linkUserId: string | null,
): boolean {
  if (!currentToken) return false;
  return !currentUserId || !linkUserId || currentUserId !== linkUserId;
}

const RESEND_HOLD_MS = 60_000;
/** The web shows "Email verified" for this long before continuing (verify-email/page.tsx:141). */
const SUCCESS_HOLD_MS = 1_200;

export default function VerifyEmailScreen() {
  const mobileCopy = useMobileCopy();
  const router = useRouter();
  const completeLogin = useCompleteLogin();
  const { token: currentToken, user: currentUser, authReady } = useAuth();
  const [stayBusy, setStayBusy] = useState(false);
  const params = useLocalSearchParams<{ token?: string }>();
  // PRO-NA-08 — the link token is captured ONCE, then removed from navigation
  // state (which reaches logs and crash breadcrumbs), as mfa-recovery-verify does.
  const [token, setToken] = useState(() =>
    typeof params.token === "string" ? params.token : "",
  );
  useEffect(() => {
    const p = params.token;
    if (typeof p === "string" && p) {
      setToken(p);
      try {
        router.setParams({ token: undefined });
      } catch {
        /* the screen keeps working with the captured token */
      }
    }
  }, [params.token, router]);
  const [state, setState] = useState<State>("verifying");
  const [email, setEmail] = useState("");
  const [resendBusy, setResendBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const fired = useRef(false);
  const session = useRef<Session | null>(null);
  const continued = useRef(false);
  // Timers die with the screen: a hold that outlived it set state on an
  // unmounted screen (and kept a test process alive for a minute).
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // Once only: the timer and the button both lead here.
  const continueToApp = useCallback(() => {
    const s = session.current;
    if (!s || continued.current) return;
    continued.current = true;
    // PRO-NA-05 — the box ticked when THIS account registered on this device
    // is recorded now; a link registered elsewhere records nothing and the
    // acceptance screen asks.
    const legalAcceptedSource = takeConsentForRegistration(s.user?.email ?? null);
    void completeLogin(
      { kind: "session", token: s.token, user: s.user },
      "email",
      legalAcceptedSource ? { legalAcceptedSource } : {},
    );
  }, [completeLogin]);

  const submit = useCallback(
    async (withPassword?: string) => {
      try {
        const result = await verifyEmailSignIn(token, withPassword);
        if (result.kind !== "session") {
          // PRO-A1-10 — verified, and this account signs in with its second
          // factor (or must enrol one first): the sign-in continues there.
          await completeLogin(result, "email");
          return;
        }
        session.current = { token: result.token, user: result.user ?? null };
        if (needsSwitchQuestion(currentToken, currentUser?.id ?? null, session.current.user?.id ?? null)) {
          // No timer: nothing continues until the person answers.
          setState("switch");
          return;
        }
        setState("success");
        timers.current.push(setTimeout(continueToApp, SUCCESS_HOLD_MS));
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === "EMAIL_VERIFICATION_PASSWORD_REQUIRED") {
          setState("password");
        } else if (code === "EMAIL_VERIFICATION_PASSWORD_INCORRECT") {
          setState("password");
          setPasswordError("That is not the password chosen for this account.");
        } else {
          // F-05 — only the server's answer about the TOKEN means it is dead.
          const status = (err as { statusCode?: number })?.statusCode ?? 0;
          if (status === 429) setState("rate-limited");
          else if (status === 0 || status >= 500) setState("unreachable");
          else setState("invalid");
        }
      }
    },
    [token, continueToApp, currentToken, currentUser, completeLogin],
  );

  // Stay signed in: the session the link created is revoked, the current one
  // is untouched. The email address is verified either way.
  const staySignedIn = useCallback(async () => {
    const s = session.current;
    setStayBusy(true);
    if (s?.token) await revokeSessionToken(s.token);
    session.current = null;
    setStayBusy(false);
    router.replace("/(tabs)");
  }, [router]);

  useEffect(() => {
    // The decision above reads who is signed in, so the link is not used before
    // the stored session has been restored (the same wait DeepLinkGate makes).
    if (!authReady) return;
    if (fired.current) return;
    fired.current = true;
    if (!token) {
      // No token is a different failure from a dead one: the web says the link was not recognised.
      setState("missing-token");
      return;
    }
    void submit();
  }, [token, submit, authReady]);

  const submitPassword = async () => {
    if (passwordBusy || !password) return;
    setPasswordBusy(true);
    setPasswordError(null);
    await submit(password);
    setPasswordBusy(false);
  };

  const resend = async () => {
    const trimmed = email.trim();
    if (resendBusy || !trimmed) return;
    setResendBusy(true);
    try {
      await resendVerification(trimmed);
      setState("resend-sent");
    } catch {
      setState("resend-error");
    } finally {
      timers.current.push(setTimeout(() => setResendBusy(false), RESEND_HOLD_MS));
    }
  };

  const backToSignIn = <ProovraButton label={mobileCopy("Back to sign in")} variant="ghost" onPress={() => router.replace("/(stack)/auth")} />;
  const form = (
    <>
      <ProovraFormField label={mobileCopy("Email address")}>
        <ProovraInput value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" accessibilityLabel={mobileCopy("Email address")} />
      </ProovraFormField>
      <ProovraButton label={resendBusy ? mobileCopy("Resend pending…") : mobileCopy("Resend verification email")} disabled={resendBusy || !email.trim()} onPress={() => void resend()} />
      {backToSignIn}
    </>
  );

  return (
    <ProovraScreen scroll={false} width="form" backdrop="auth">
      <ProovraSection title={mobileCopy("Verifying your email")}>
        <ProovraCard>
          {state === "verifying" ? (
            <View style={styles.stack}>
              <ProovraLoadingState label={mobileCopy("Confirming your account")} />
              <ProovraText variant="bodySm" color={theme.color.ink.secondary} center>
                {mobileCopy("One moment while we confirm the verification link.")}
              </ProovraText>
            </View>
          ) : state === "password" ? (
            <View style={styles.stack} testID="verify-password">
              <ProovraText variant="label" weight="semibold" color={theme.color.ink.secondary}>{mobileCopy("One more step")}</ProovraText>
              <ProovraText variant="h3" weight="semibold">{mobileCopy("Confirm your password")}</ProovraText>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {mobileCopy("Enter the password you chose when you created this account to finish verifying your email.")}
              </ProovraText>
              <ProovraFormField label={mobileCopy("Password")}>
                <ProovraInput value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" accessibilityLabel={mobileCopy("Password")} />
              </ProovraFormField>
              {passwordError ? (
                <View testID="verify-password-error"><ProovraText variant="bodySm" color={theme.color.status.risk.fg}>{passwordError}</ProovraText></View>
              ) : null}
              <ProovraButton label={passwordBusy ? mobileCopy("Verifying…") : mobileCopy("Verify my email")} disabled={passwordBusy || !password} onPress={() => void submitPassword()} />
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {mobileCopy("Did you not create this account, or forgot the password? Set a new password from a link sent to this address. It replaces any password already on the account.")}
              </ProovraText>
              <ProovraButton label={mobileCopy("Set a new password")} variant="ghost" onPress={() => router.replace("/(stack)/forgot-password")} />
            </View>
          ) : state === "success" ? (
            <View style={styles.stack} testID="verify-success">
              <ProovraText variant="label" weight="semibold" color={theme.color.status.verified.fg}>{mobileCopy("Verified")}</ProovraText>
              <ProovraText variant="h3" weight="semibold">{mobileCopy("Email verified")}</ProovraText>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {mobileCopy("Your account has been successfully verified. You’ll land in your PROOVRA workspace in a moment.")}
              </ProovraText>
              <ProovraButton label={mobileCopy("Continue to PROOVRA")} onPress={continueToApp} />
            </View>
          ) : state === "switch" ? (
            <View style={styles.stack} testID="verify-switch-account">
              <ProovraText variant="label" weight="semibold" color={theme.color.status.verified.fg}>{mobileCopy("Email verified")}</ProovraText>
              <ProovraText variant="h3" weight="semibold">{mobileCopy("Switch account?")}</ProovraText>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {`This device is signed in as ${currentUser?.email ?? "another account"}. The link you opened belongs to ${session.current?.user?.email ?? "a different account"}.`}
              </ProovraText>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {mobileCopy("Switching signs the current account out on this device, ends any capture in progress and removes what it left here. If you did not expect this link, stay signed in.")}
              </ProovraText>
              <ProovraButton label={mobileCopy("Switch to this account")} variant="secondary" disabled={stayBusy} onPress={continueToApp} />
              <ProovraButton label={mobileCopy("Stay signed in")} loading={stayBusy} onPress={() => void staySignedIn()} />
            </View>
          ) : state === "missing-token" ? (
            <View style={styles.stack} testID="verify-missing-token">
              <ProovraText variant="label" weight="semibold" color={theme.color.status.risk.fg}>{mobileCopy("Missing token")}</ProovraText>
              <ProovraText variant="h3" weight="semibold">{mobileCopy("Verification link not recognised")}</ProovraText>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {mobileCopy("Open the verification link directly from your email. If you no longer have it, you can request a new one from the sign-in page.")}
              </ProovraText>
              {backToSignIn}
            </View>
          ) : state === "invalid" ? (
            <View style={styles.stack} testID="verify-invalid">
              <ProovraText variant="label" weight="semibold" color={theme.color.status.risk.fg}>{mobileCopy("Link expired")}</ProovraText>
              <ProovraText variant="h3" weight="semibold">{mobileCopy("Verification link invalid or expired")}</ProovraText>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {mobileCopy("This link has already been used or has expired. Enter your email and we’ll send a fresh verification email.")}
              </ProovraText>
              {form}
            </View>
          ) : state === "rate-limited" || state === "unreachable" ? (
            <View style={styles.stack} testID={`verify-${state}`}>
              <ProovraText variant="label" weight="semibold" color={theme.color.status.risk.fg}>
                {state === "rate-limited" ? mobileCopy("Too many attempts") : mobileCopy("Not confirmed yet")}
              </ProovraText>
              <ProovraText variant="h3" weight="semibold">
                {state === "rate-limited" ? mobileCopy("Too many attempts — wait a moment") : mobileCopy("We couldn’t check your link just now")}
              </ProovraText>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {state === "rate-limited"
                  ? mobileCopy("There have been too many verification attempts from this connection. Wait a minute and try again — your link still works.")
                  : mobileCopy("PROOVRA could not be reached to confirm this link. Check your connection and try again — your link has not been used and still works.")}
              </ProovraText>
              <ProovraButton
                label={mobileCopy("Try again")}
                onPress={() => {
                  setState("verifying");
                  void submit();
                }}
              />
              {backToSignIn}
            </View>
          ) : state === "resend-sent" ? (
            <View style={styles.stack} testID="verify-resend-sent">
              <ProovraText variant="label" weight="semibold" color={theme.color.status.verified.fg}>{mobileCopy("Email sent")}</ProovraText>
              <ProovraText variant="h3" weight="semibold">{mobileCopy("Check your inbox")}</ProovraText>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {mobileCopy("If an account exists for that address and still needs verification, we’ve sent a fresh link. Verification links expire after 24 hours.")}
              </ProovraText>
              {backToSignIn}
            </View>
          ) : (
            <View style={styles.stack} testID="verify-resend-error">
              <ProovraText variant="label" weight="semibold" color={theme.color.status.risk.fg}>{mobileCopy("Retry needed")}</ProovraText>
              <ProovraText variant="h3" weight="semibold">{mobileCopy("We couldn’t send the email")}</ProovraText>
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {mobileCopy("Please wait a moment and try again. If the issue persists, contact support.")}
              </ProovraText>
              {form}
            </View>
          )}
          <ProovraText variant="label" color={theme.color.ink.muted} center style={styles.hint}>
            {mobileCopy("Open the verification link on the device where you are signing in.")}
          </ProovraText>
        </ProovraCard>
      </ProovraSection>
    </ProovraScreen>
  );
}

const styles = StyleSheet.create({ stack: { gap: theme.space.s2 }, hint: { marginTop: theme.space.s4 } });
