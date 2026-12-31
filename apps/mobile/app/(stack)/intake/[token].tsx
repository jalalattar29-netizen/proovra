import { useMobileCopy } from "../../../src/mobile-copy";
/**
 * EXTERNAL INTAKE — the native port of `apps/web/app/intake/[token]`.
 *
 * A generic contributor surface for ANY workspace category, driven entirely by
 * the workflow template snapshot the public validation endpoint returns. There
 * is no branch per industry here, exactly as there is none on the web.
 *
 * The contributor is not a PROOVRA user. Every call goes through
 * `publicFetch`, so the app's own session is never attached — an upload must
 * be attributed to the intake token, not to whichever account happens to be
 * signed in on this device.
 *
 * The flow is the web's: validate → identity (where the link allows it) →
 * consent → capture → submit. Consent is an explicit recorded act, because an
 * intake that captured evidence without recording what the person agreed to is
 * the kind of gap that matters years later in front of somebody who was not
 * there.
 */
import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import * as Crypto from "expo-crypto";
import { useLocalSearchParams, useRouter } from "expo-router";

import { publicFetch } from "../../../src/api";
import { heldIntakeSession, holdIntakeSession, releaseIntakeSession } from "../../../src/intake/intake-resume";
import { formatUserDateTime } from "../../../src/lib/date";
import { theme } from "../../../src/theme/theme";
import {
  ProovraScreen,
  ProovraCard,
  ProovraText,
  ProovraButton,
  ProovraBadge,
  ProovraInput,
  ProovraFormField,
  ProovraPageHeader,
  ProovraPageSection,
  ProovraLoadingState,
  ProovraEmpty,
} from "../../../src/ui";
import {
  buildIntakeCaptureHref,
  buildIntakeConsentBody,
  buildIntakeConsentPath,
  buildIntakeIdentityBody,
  buildIntakeIdentityPath,
  buildIntakeValidatePath,
  classifyIntakeFailure,
  intakeStepFailure,
  identityFieldsFor,
  intakeFailureMessage,
  intakeFailureNote,
  intakeFailureTitle,
  intakeDisclosure,
  intakeItemMetaLine,
  intakeResumeHeaders,
  parseValidatedIntake,
  type IntakeFailure,
  type ValidatedIntake,
} from "../../../src/product/external-intake";

type Phase =
  | { kind: "validating" }
  | { kind: "identity"; intake: ValidatedIntake }
  | { kind: "consent"; intake: ValidatedIntake }
  | { kind: "ready"; intake: ValidatedIntake }
  | { kind: "failed"; failure: IntakeFailure };

export default function IntakeScreen() {
  const mobileCopy = useMobileCopy();
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const token = Array.isArray(params.token) ? params.token[0] : params.token;

  const [phase, setPhase] = useState<Phase>({ kind: "validating" });
  const [pseudonym, setPseudonym] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  // PRO-NC-07 — a recoverable identity/consent error stays on the step.
  const [stepError, setStepError] = useState<string | null>(null);

  const validate = useCallback(async () => {
    if (!token) {
      setPhase({ kind: "failed", failure: "INVALID" });
      return;
    }
    try {
      // PRO-115 — a reopen presents this device's own open session, so the
      // server resumes it instead of opening another (the web's UC-WEB-003).
      const intake = parseValidatedIntake(
        await publicFetch(buildIntakeValidatePath(token), {
          method: "GET",
          headers: intakeResumeHeaders(heldIntakeSession(token)),
        }),
      );
      if (!intake) {
        releaseIntakeSession(token);
        setPhase({ kind: "failed", failure: "INVALID" });
        return;
      }
      if (intake.session) holdIntakeSession(token, intake.session.id, intake.parts);
      else releaseIntakeSession(token);
      // A resumed session that already recorded consent goes straight back to
      // its files; consent is recorded once, not re-asked.
      if (intake.resumed && intake.session?.consentAcceptedAtIso) {
        setPhase({ kind: "ready", intake });
        return;
      }
      // An anonymous link still offers a pseudonym; a named one asks for a
      // name. Either way identity comes before consent, because consent is
      // recorded against whoever is giving it.
      setPhase({ kind: "identity", intake });
    } catch (err) {
      releaseIntakeSession(token);
      setPhase({ kind: "failed", failure: classifyIntakeFailure(err) });
    }
  }, [token]);

  useEffect(() => {
    void validate();
  }, [validate]);

  const submitIdentity = useCallback(async () => {
    if (phase.kind !== "identity" || !token || !phase.intake.session) return;
    setBusy(true);
    try {
      await publicFetch(buildIntakeIdentityPath(token, phase.intake.session.id), {
        method: "POST",
        body: JSON.stringify(
          buildIntakeIdentityBody({
            pseudonym,
            submitterDisplayName: displayName,
            submitterEmail: email,
          }),
        ),
      });
      setStepError(null);
      setPhase({ kind: "consent", intake: phase.intake });
    } catch (err) {
      const outcome = intakeStepFailure(err);
      if (outcome.terminal) setPhase({ kind: "failed", failure: outcome.failure });
      else setStepError(outcome.message);
    } finally {
      setBusy(false);
    }
  }, [phase, token, pseudonym, displayName, email]);

  // The web consent step: the disclosure shown IS the one hashed and recorded,
  // "I have read and accept" is required, identity disclosure only when named.
  const [termsAcknowledged, setTermsAcknowledged] = useState(false);
  const [identityDisclosed, setIdentityDisclosed] = useState(false);
  const acceptConsent = useCallback(async () => {
    if (phase.kind !== "consent" || !token || !phase.intake.session || !termsAcknowledged) return;
    setBusy(true);
    try {
      const disclosure = intakeDisclosure(phase.intake.template);
      const disclosureTextHash = (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, disclosure.text)).toLowerCase();
      await publicFetch(buildIntakeConsentPath(token, phase.intake.session.id), {
        method: "POST",
        body: JSON.stringify(
          buildIntakeConsentBody({
            policyVersion: disclosure.policyVersion,
            disclosureTextHash,
            termsAcknowledged,
            identityDisclosed: !phase.intake.template.isAnonymous && identityDisclosed,
          }),
        ),
      });
      setStepError(null);
      setPhase({ kind: "ready", intake: phase.intake });
    } catch (err) {
      const outcome = intakeStepFailure(err);
      if (outcome.terminal) setPhase({ kind: "failed", failure: outcome.failure });
      else setStepError(outcome.message);
    } finally {
      setBusy(false);
    }
  }, [phase, token, termsAcknowledged, identityDisclosed]);

  const intake = phase.kind === "failed" || phase.kind === "validating" ? null : phase.intake;
  const fields = intake ? identityFieldsFor(intake.template) : null;

  return (
    <ProovraScreen testID="external-intake">
      <ProovraPageHeader
        title={intake?.template.name ?? "Evidence request"}
        eyebrow="Secure intake"
        subtitle={intake?.template.description ?? undefined}
      />

      {phase.kind === "validating" ? <ProovraLoadingState label={mobileCopy("Opening your link")} /> : null}

      {stepError && (phase.kind === "identity" || phase.kind === "consent") ? (
        <ProovraCard>
          <ProovraText variant="bodySm" color={theme.color.status.pending.fg} testID="intake-step-error">
            {stepError}
          </ProovraText>
        </ProovraCard>
      ) : null}

      {phase.kind === "failed" ? (
        <ProovraEmpty
          presence="page"
          title={intakeFailureTitle(phase.failure)}
          purpose={intakeFailureMessage(phase.failure)}
          note={intakeFailureNote(phase.failure)}
        />
      ) : null}

      {intake?.request ? (
        <ProovraCard>
          <ProovraText variant="body" weight="semibold">
            {intake.request.title ?? "What has been asked for"}
          </ProovraText>
          {/* The web completion bar (IntakeCompletionProgress): the server's numbers only. */}
          {intake.request.completion ? (
            <View style={{ gap: 4 }} testID="intake-completion">
              <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <ProovraText variant="label" weight="semibold">{mobileCopy("Completion")}</ProovraText>
                <ProovraBadge label={`${intake.request.completion.completionPercent}%`} tone="neutral" />
                <ProovraBadge
                  label={intake.request.completion.reviewReady ? mobileCopy("Review-ready") : mobileCopy("Required items remaining")}
                  tone={intake.request.completion.reviewReady ? "verified" : "pending"}
                />
              </View>
              <ProovraText variant="label" color={theme.color.ink.secondary}>
                {`Required: ${intake.request.completion.requiredFulfilled} / ${intake.request.completion.requiredTotal} · Optional: ${intake.request.completion.optionalFulfilled} / ${intake.request.completion.optionalTotal}`}
              </ProovraText>
            </View>
          ) : null}
          {intake.request.items.length > 0
            ? intake.request.items.map((d, i) => (
                <View key={i} style={{ gap: 2 }}>
                  <ProovraText variant="bodySm" weight="semibold">{`${d.title}${d.required ? " (required)" : " (optional)"}`}</ProovraText>
                  {d.description ? <ProovraText variant="label" color={theme.color.ink.secondary}>{d.description}</ProovraText> : null}
                  <ProovraText variant="label" color={theme.color.ink.muted}>{intakeItemMetaLine(d)}</ProovraText>
                </View>
              ))
            : intake.request.deliverables.map((d, i) => (
                <ProovraText key={i} variant="label" color={theme.color.ink.secondary}>
                  {`• ${d}`}
                </ProovraText>
              ))}
          {intake.request.dueAtIso ? (
            <ProovraBadge label={`Due ${formatUserDateTime(intake.request.dueAtIso)}`} tone="pending" />
          ) : null}
        </ProovraCard>
      ) : null}

      {phase.kind === "identity" && fields ? (
        <ProovraPageSection title={mobileCopy("About you")}>
          <ProovraCard>
            {/*
              Only the fields this link's intake mode permits. Offering an
              email box on an anonymous link would invite a contributor to type
              an address that is then discarded — worse than not asking.
            */}
            {fields.pseudonym ? (
              <ProovraFormField label={mobileCopy("A name to be known by (optional)")}>
                <ProovraInput
                  value={pseudonym}
                  onChangeText={setPseudonym}
                  placeholder={mobileCopy("You can stay anonymous")}
                  accessibilityLabel={mobileCopy("A name to be known by")}
                />
              </ProovraFormField>
            ) : null}
            {fields.displayName ? (
              <ProovraFormField label={mobileCopy("Your name")}>
                <ProovraInput
                  value={displayName}
                  onChangeText={setDisplayName}
                  placeholder={mobileCopy("Your name")}
                  autoCapitalize="words"
                  accessibilityLabel={mobileCopy("Your name")}
                />
              </ProovraFormField>
            ) : null}
            {fields.email ? (
              <ProovraFormField label={mobileCopy("Your email")}>
                <ProovraInput
                  value={email}
                  onChangeText={setEmail}
                  placeholder="you@example.com"
                  keyboardType="email-address"
                  accessibilityLabel={mobileCopy("Your email")}
                />
              </ProovraFormField>
            ) : null}
            <ProovraButton label={mobileCopy("Continue")} loading={busy} onPress={() => void submitIdentity()} />
          </ProovraCard>
        </ProovraPageSection>
      ) : null}

      {phase.kind === "consent" ? (
        <ProovraPageSection title={mobileCopy("Before you send anything")}>
          <ProovraCard>
            {/*
              Consent is an explicit recorded act, not a checkbox nobody kept.
              An intake that captured evidence without recording what the
              person agreed to is the kind of gap that matters years later, in
              front of somebody who was not there.
            */}
            <ProovraText variant="bodySm" testID="intake-disclosure">{intakeDisclosure(phase.intake.template).text}</ProovraText>
            <ProovraText variant="label" color={theme.color.ink.secondary}>
              {mobileCopy("What you send is preserved as evidence by the organization that sent you this link. Its integrity is recorded so it can be checked later. PROOVRA does not decide whether what you send is true, who created it, or whether it is admissible anywhere.")}
            </ProovraText>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: termsAcknowledged }}
              accessibilityLabel={mobileCopy("I have read and accept the terms above.")}
              onPress={() => setTermsAcknowledged((v) => !v)}
              style={{ flexDirection: "row", gap: theme.space.s2, alignItems: "center" }}
            >
              <ProovraText variant="bodySm">{termsAcknowledged ? "☑" : "☐"}</ProovraText>
              <ProovraText variant="bodySm">{mobileCopy("I have read and accept the terms above.")}</ProovraText>
            </Pressable>
            {!phase.intake.template.isAnonymous ? (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: identityDisclosed }}
                accessibilityLabel={mobileCopy("My submission may be associated with my email address.")}
                onPress={() => setIdentityDisclosed((v) => !v)}
                style={{ flexDirection: "row", gap: theme.space.s2, alignItems: "center" }}
              >
                <ProovraText variant="bodySm">{identityDisclosed ? "☑" : "☐"}</ProovraText>
                <ProovraText variant="bodySm">{mobileCopy("My submission may be associated with my email address. The sender needs this to know who responded.")}</ProovraText>
              </Pressable>
            ) : null}
            <ProovraButton
              label={mobileCopy("I understand — continue")}
              loading={busy}
              disabled={!termsAcknowledged}
              onPress={() => void acceptConsent()}
            />
            <ProovraButton label={mobileCopy("Not now")} variant="ghost" onPress={() => router.replace("/")} />
          </ProovraCard>
        </ProovraPageSection>
      ) : null}

      {phase.kind === "ready" && phase.intake.session ? (
        <ProovraPageSection title={mobileCopy("What to send")}>
          <ProovraCard>
            {phase.intake.template.steps.length === 0 ? (
              <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
                {mobileCopy("Add the files you were asked for.")}
              </ProovraText>
            ) : (
              <View style={{ gap: theme.space.s2 }}>
                {phase.intake.template.steps.map((s) => (
                  <View key={s.id} style={{ gap: 2 }}>
                    <ProovraText variant="bodySm" weight="semibold">
                      {s.label}
                      {s.required ? mobileCopy(" (required)") : ""}
                    </ProovraText>
                    {s.description ? (
                      <ProovraText variant="label" color={theme.color.ink.muted}>
                        {s.description}
                      </ProovraText>
                    ) : null}
                  </View>
                ))}
              </View>
            )}
            {phase.intake.resumed && phase.intake.parts.length > 0 ? (
              <View testID="intake-resumed-parts">
                <ProovraText variant="label" color={theme.color.ink.secondary}>
                  {`Welcome back. ${phase.intake.parts.length} file${phase.intake.parts.length === 1 ? " is" : "s are"} already part of this submission.`}
                </ProovraText>
              </View>
            ) : null}
            <ProovraButton
              label={mobileCopy("Add files")}
              onPress={() =>
                // The link's location policy (the server's submit gate) and its
                // checklist ride along: the capture step cannot re-validate.
                router.push(buildIntakeCaptureHref(token ?? "", phase.intake.session!.id, phase.intake.template))
              }
            />
          </ProovraCard>
        </ProovraPageSection>
      ) : null}
    </ProovraScreen>
  );
}
