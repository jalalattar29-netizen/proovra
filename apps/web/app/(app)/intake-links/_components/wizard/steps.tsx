"use client";
import { useIntakeVerifyCopy as useExpansionCopy } from "../../../../../lib/intake-verify-copy/use-intake-verify-copy";

/**
 * Intake links wizard — the four steps.
 *
 * Each step is a pure render over the shared `WizardState` plus an `onPatch`
 * callback. No step fetches, no step mutates, and no step owns a copy of the
 * form — which is what makes Back/Continue lossless.
 */

import * as React from "react";
import { CUSTOMER_ID_MAX_LENGTH } from "@proovra/shared";

import { AppListbox } from "../../../../../components/app-primitives/AppListbox";
import { AppStatusBadge } from "../../../../../components/app-primitives/AppStatusBadge";
import { INTAKE_LINK_LOCATION_POLICY_OPTIONS } from "@proovra/shared";
import type { IntakeLinkLocationPolicy } from "@proovra/shared";

import {
  ACCEPTED_KIND_OPTIONS,
  CONSENT_TEXT_MAX,
  DELIVERY_CHANNELS,
  EXPIRY_HOURS_MAX,
  EXPIRY_HOURS_MIN,
  EXPIRY_PRESETS,
  MAX_FILES_MAX,
  MAX_FILES_MIN,
  RECIPIENT_EMAIL_MAX,
  RECIPIENT_LABEL_MAX,
  RECIPIENT_PHONE_MAX,
  REQUEST_PURPOSES,
  SENDER_NAME_MAX,
  expiryFromHours,
  findRequestPurpose,
  requiredRecipientField,
  type AcceptedKind,
  type DeliveryChannelWire,
} from "../../../../../lib/intake-links/catalog";
import {
  INTAKE_MODE_VOCABULARY,
  channelLabel,
  intakeModeLabel,
  type IntakeModeWireValue,
} from "../../../../../lib/intake-links/vocabulary";
import { formatUserDateTime } from "../../../../../lib/date";
import type { SenderTransportInfo, WorkflowTemplateRow } from "../../_lib/types";
import {
  channelUnavailableReason,
  eligibleIntakeModes,
  type WizardErrors,
  type WizardState,
} from "../../_lib/wizardState";
import {
  AcceptedKindIcon,
  DeliveryChannelIcon,
  RequestPurposeGlyph,
} from "../icons";
import { ChoiceCards, Field, KindChips } from "./fields";
import { MessagePreview, type PreviewChannel } from "./MessagePreview";

/** Same bound the API enforces, imported so the two cannot drift. */
const CUSTOMER_ID_MAX = CUSTOMER_ID_MAX_LENGTH;

/**
 * THESE FIELDS DESCRIBE A THIRD PARTY, NOT THE PERSON FILLING THEM IN.
 *
 * The recipient of an intake link is somebody the operator is sending a
 * request TO. `autocomplete="tel"` and `autocomplete="email"` — which is what
 * these fields carried — are the WHATWG tokens for the CURRENT USER'S OWN
 * telephone number and email address. So the form was asking the browser to
 * offer the operator's own contact details as the recipient's, and the
 * recipient label carried no token at all, leaving the browser to guess the
 * field's meaning from its id and its label text.
 *
 * This was reported from production as an apparent cross-account leak: an
 * operator signed into a second account saw a name and phone number from the
 * first offered before typing anything, including in a private window. A full
 * audit proved no PROOVRA involvement — no API supplies suggestions, no
 * browser storage holds recipient data, no application cache survives the
 * account switch, and no element in the page produces the suggestion. The
 * values come from the browser's own saved identity, invited in by these
 * tokens.
 *
 * `section-*` puts the three fields in an autofill section of their own, so
 * they are filled as a group rather than as the page's primary identity
 * fields. They stay standards-aligned rather than becoming
 * `autocomplete="off"`: browsers disregard `off` on many fields, and turning
 * it on everywhere would remove legitimate convenience — an operator sending
 * to the same recipient twice should still be helped by their own browser.
 *
 * WHAT THIS DOES NOT DO. It changes nothing about what is stored, delivered,
 * searched or disclosed, and masks nothing from an operator entitled to type
 * it. It changes what the BROWSER is told these fields mean.
 */
const RECIPIENT_AUTOFILL = {
  name: "section-intake-recipient name",
  email: "section-intake-recipient email",
  tel: "section-intake-recipient tel",
} as const;

export const FIELD_IDS = {
  purpose: "ilk-f-purpose",
  recipientLabel: "ilk-f-recipient-label",
  customerId: "ilk-f-customer-id",
  recipientEmail: "ilk-f-email",
  recipientPhone: "ilk-f-phone",
  senderName: "ilk-f-sender-name",
  expiry: "ilk-f-expiry",
  expiryHours: "ilk-f-expiry-hours",
  maxFiles: "ilk-f-max-files",
  consent: "ilk-f-consent",
} as const;

export type StepProps = {
  state: WizardState;
  errors: WizardErrors;
  onPatch: (patch: Partial<WizardState>) => void;
  templates: ReadonlyArray<WorkflowTemplateRow>;
  transport: SenderTransportInfo | null;
  workspaceName: string;
};

// ===========================================================================
// Step 1 — Request
// ===========================================================================

export function StepRequest({
  state,
  errors,
  onPatch,
  templates,
}: StepProps) {
  const expansionCopy = useExpansionCopy();
  const builtInSlugs = new Set(REQUEST_PURPOSES.map((p) => p.slug));
  const workspaceTemplates = templates.filter((t) => !builtInSlugs.has(t.slug));

  const options = [
    ...REQUEST_PURPOSES.map((p) => ({
      value: p.slug,
      label: expansionCopy.text(p.label),
      description: expansionCopy.text(p.description),
    })),
    ...workspaceTemplates.map((t) => ({
      value: t.slug,
      label: t.name,
      description: "Template configured for this workspace",
    })),
  ];

  const selectedPurpose = findRequestPurpose(state.purposeSlug);
  const selectedTemplate = templates.find((t) => t.slug === state.purposeSlug);
  const purposeDescription =
    selectedPurpose?.description ??
    selectedTemplate?.description ??
    "A workspace template. Its collection rules follow the settings below.";

  const eligible = eligibleIntakeModes(state.purposeSlug, templates);

  return (
    <>
      <Field
        label={expansionCopy.text("What are you asking for?")}
        htmlFor={FIELD_IDS.purpose}
        help={selectedPurpose ? expansionCopy.text(purposeDescription) : purposeDescription}
        error={errors.purposeSlug ?? null}
      >
        <AppListbox
          id={FIELD_IDS.purpose}
          value={state.purposeSlug}
          options={options}
          onChange={(slug) => {
            const purpose = findRequestPurpose(slug);
            onPatch({
              purposeSlug: slug,
              // A purpose change re-seeds the recommended file types ONLY
              // while the operator has not deliberately chosen a set. Once
              // they have, their choice survives — silently overwriting it is
              // how a "documents only" request ends up accepting video.
              ...(purpose && !state.kindsTouched
                ? { acceptedKinds: [...purpose.recommendedKinds] }
                : {}),
            });
          }}
          ariaLabel={expansionCopy.text("What are you asking for?")}
        />
      </Field>

      {expansionCopy.text(selectedPurpose ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note" data-intake-link-purpose-glyph>
          <span className="ilk-choice__icon">
            <RequestPurposeGlyph icon={selectedPurpose.icon} size={16} />
          </span>{expansionCopy.text(" ")}{expansionCopy.text("Suggested file types:")}{expansionCopy.text(" ")}
          {expansionCopy.text(selectedPurpose.recommendedKinds
            .map(
              (k) =>
                expansionCopy.text(ACCEPTED_KIND_OPTIONS.find((o) => o.value === k)?.label ?? k),
            )
            .join(", "))}{expansionCopy.text(". You can change them in step 3.")}</p>
      ) : null)}

      <ChoiceCards<IntakeModeWireValue>
        name="intake-mode"
        testAttr="intake-link-mode"
        legend={expansionCopy.text("How should the link work?")}
        columns={2}
        value={state.intakeMode}
        onChange={(intakeMode) => onPatch({ intakeMode })}
        error={errors.intakeMode ?? null}
        help={expansionCopy.text("Reuse and contributor identity are one setting in PROOVRA — each option below states both.")}
        options={(
          [
            "EXTERNAL_ONE_TIME",
            "EXTERNAL_REUSABLE",
            "EXTERNAL_ANONYMOUS",
            "EXTERNAL_PSEUDONYMOUS",
          ] as IntakeModeWireValue[]
        ).map((mode) => ({
          value: mode,
          title: INTAKE_MODE_VOCABULARY[mode].label,
          description: INTAKE_MODE_VOCABULARY[mode].description,
          disabled: !eligible.includes(mode),
          disabledReason: "This request type doesn't support this link type.",
        }))}
      />
    </>
  );
}

// ===========================================================================
// Step 2 — Delivery and sender
// ===========================================================================

export function StepDelivery({
  state,
  errors,
  onPatch,
  transport,
  workspaceName,
}: StepProps) {
  const expansionCopy = useExpansionCopy();
  const requires = requiredRecipientField(state.channel);

  const senderOptions = [
    {
      value: "PROOVRA" as const,
      title: "PROOVRA",
      description: "A neutral sender name. Best when the request should not name you.",
    },
    ...(workspaceName
      ? [
          {
            value: "WORKSPACE" as const,
            title: "Workspace name",
            description: `Shows “${workspaceName} via PROOVRA”.`,
          },
        ]
      : []),
    {
      value: "CUSTOM" as const,
      title: "Custom name",
      description: "Show a company, case, or sender name of your choosing.",
    },
  ];

  return (
    <>
      <ChoiceCards<DeliveryChannelWire>
        name="delivery-channel"
        testAttr="intake-link-delivery-method"
        legend={expansionCopy.text("How should the link reach them?")}
        columns={2}
        value={state.channel}
        onChange={(channel) => onPatch({ channel, channelTouched: true })}
        error={errors.channel ?? null}
        help={expansionCopy.text("Only the channel you pick is used. PROOVRA never sends on two channels at once.")}
        options={DELIVERY_CHANNELS.map((c) => {
          const unavailable = channelUnavailableReason(c.value, transport);
          return {
            value: c.value,
            title: c.label,
            description: c.description,
            icon: <DeliveryChannelIcon icon={c.icon} size={16} />,
            disabled: Boolean(unavailable),
            disabledReason: "Not configured on this deployment.",
          };
        })}
      />

      <Field
        label={expansionCopy.text("Recipient label")}
        htmlFor={FIELD_IDS.recipientLabel}
        help={expansionCopy.text("Optional. Shown to the recipient as the “Reference” line of an emailed link — for example “Claim 4842”. Do not put internal remarks here.")}
      >
        <input
          id={FIELD_IDS.recipientLabel}
          name="intakeRecipientLabel"
          className="app-form-input"
          type="text"
          autoComplete={RECIPIENT_AUTOFILL.name}
          value={state.recipientLabel}
          maxLength={RECIPIENT_LABEL_MAX}
          onChange={(e) =>
            onPatch({
              recipientLabel: e.target.value.slice(0, RECIPIENT_LABEL_MAX),
            })
          }
          data-intake-link-recipient-label
        />
      </Field>

      {/*
        CUSTOMER ID — optional, and always shown, because it belongs to the
        organization's own bookkeeping rather than to the delivery channel.
        One line of help; the semantics are not over-explained here.
      */}
      <Field
        label={expansionCopy.text("Customer ID (optional)")}
        htmlFor={FIELD_IDS.customerId}
        help={expansionCopy.text("Your organization's identifier for this customer.")}
        error={errors.customerId ?? null}
      >
        <input
          id={FIELD_IDS.customerId}
          name="intakeCustomerId"
          className="app-form-input"
          type="text"
          inputMode="text"
          autoComplete="off"
          placeholder={expansionCopy.text("CUST-849271")}
          value={state.customerId}
          maxLength={CUSTOMER_ID_MAX}
          aria-invalid={Boolean(errors.customerId)}
          aria-describedby={
            errors.customerId ? `${FIELD_IDS.customerId}-error` : undefined
          }
          onChange={(e) =>
            onPatch({ customerId: e.target.value.slice(0, CUSTOMER_ID_MAX) })
          }
          data-intake-link-customer-id
        />
      </Field>

      {requires === "email" ? (
        <Field
          label={expansionCopy.text("Recipient email")}
          htmlFor={FIELD_IDS.recipientEmail}
          required
          error={errors.recipientEmail ?? null}
        >
          <input
            id={FIELD_IDS.recipientEmail}
            name="intakeRecipientEmail"
            className="app-form-input"
            type="email"
            autoComplete={RECIPIENT_AUTOFILL.email}
            value={state.recipientEmail}
            maxLength={RECIPIENT_EMAIL_MAX}
            aria-invalid={Boolean(errors.recipientEmail)}
            aria-describedby={
              errors.recipientEmail ? `${FIELD_IDS.recipientEmail}-error` : undefined
            }
            onChange={(e) =>
              onPatch({
                recipientEmail: e.target.value.slice(0, RECIPIENT_EMAIL_MAX),
              })
            }
            data-intake-link-email
          />
        </Field>
      ) : null}

      {expansionCopy.text(requires === "phone" ? (
        <Field
          label={expansionCopy.text("Recipient phone")}
          htmlFor={FIELD_IDS.recipientPhone}
          required
          help={expansionCopy.text("International format with country code, for example +14155550123.")}
          error={errors.recipientPhone ?? null}
        >
          <input
            id={FIELD_IDS.recipientPhone}
            name="intakeRecipientPhone"
            className="app-form-input ilk-ltr"
            type="tel"
            inputMode="tel"
            autoComplete={RECIPIENT_AUTOFILL.tel}
            placeholder={expansionCopy.text("+14155550123")}
            value={state.recipientPhone}
            maxLength={RECIPIENT_PHONE_MAX}
            aria-invalid={Boolean(errors.recipientPhone)}
            aria-describedby={
              errors.recipientPhone ? `${FIELD_IDS.recipientPhone}-error` : undefined
            }
            onChange={(e) =>
              onPatch({
                recipientPhone: e.target.value.slice(0, RECIPIENT_PHONE_MAX),
              })
            }
            data-intake-link-phone
          />
        </Field>
      ) : null)}

      {expansionCopy.text(requires === "none" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-alert" data-intake-link-manual-note>{expansionCopy.text("Nothing is sent for a copy-link request. You'll get the secure link once, right after it is created, to share however you want.")}</p>
      ) : null)}

      <ChoiceCards
        name="sender-display-mode"
        testAttr="intake-link-sender-card"
        legend={expansionCopy.text("Request appears from")}
        value={state.senderMode}
        onChange={(senderMode) => onPatch({ senderMode })}
        help={expansionCopy.text("“via PROOVRA” is always appended so the recipient can verify who sent it.")}
        options={senderOptions}
      />

      {expansionCopy.text(state.senderMode === "CUSTOM" ? (
        <Field
          label={expansionCopy.text("Display name")}
          htmlFor={FIELD_IDS.senderName}
          required
          help={expansionCopy.text("Shown in the request before “via PROOVRA”.")}
          error={errors.senderName ?? null}
        >
          <input
            id={FIELD_IDS.senderName}
            className="app-form-input"
            type="text"
            placeholder={expansionCopy.text("Smith & Partners")}
            value={state.senderName}
            maxLength={SENDER_NAME_MAX}
            aria-invalid={Boolean(errors.senderName)}
            aria-describedby={
              errors.senderName ? `${FIELD_IDS.senderName}-error` : undefined
            }
            onChange={(e) => onPatch({ senderName: e.target.value })}
            data-intake-link-sender-custom-name="true"
          />
        </Field>
      ) : null)}
    </>
  );
}

// ===========================================================================
// Step 3 — Collection rules
// ===========================================================================

export function StepRules({ state, errors, onPatch }: StepProps) {
  const expansionCopy = useExpansionCopy();
  const expiryOptions = [
    ...EXPIRY_PRESETS.map((p) => ({
      value: String(p.hours),
      label: expansionCopy.text(p.label),
    })),
    { value: "custom", label: "Custom…" },
  ];

  return (
    <>
      <ChoiceCards<IntakeLinkLocationPolicy>
        name="location-policy"
        testAttr="intake-link-location-card"
        legend={expansionCopy.text("Location collection")}
        value={state.locationPolicy}
        onChange={(locationPolicy) => onPatch({ locationPolicy })}
        help={expansionCopy.text("Location comes from the contributor's own browser, only after they tap Share. It is stored on the submitted evidence and labelled “Contributor browser permission” — it records what their device reported, not proof of where they were.")}
        options={INTAKE_LINK_LOCATION_POLICY_OPTIONS.map((opt) => ({
          value: opt.value,
          title: opt.title,
          description:
            opt.value === "REQUIRED"
              ? "Contributors must share location before submitting. If their device cannot provide it, they can still submit and the submission records that location was unavailable."
              : opt.description,
          note: opt.value === "OPTIONAL" ? "Recommended" : undefined,
        }))}
      />

      <div className="ilk-field-row">
        <Field
          label={expansionCopy.text("Link expires in")}
          htmlFor={FIELD_IDS.expiry}
          help={`Expires ${formatUserDateTime(expiryFromHours(state.expiresInHours))} in your local time. Stored and sent as UTC.`}
          error={errors.expiresInHours ?? null}
        >
          <AppListbox
            id={FIELD_IDS.expiry}
            value={
              state.expiryChoice === "custom"
                ? "custom"
                : String(state.expiryChoice)
            }
            options={expiryOptions}
            ariaLabel={expansionCopy.text("Link expires in")}
            onChange={(v) => {
              if (v === "custom") {
                onPatch({ expiryChoice: "custom" });
                return;
              }
              const hours = Number(v);
              onPatch({ expiryChoice: hours, expiresInHours: hours });
            }}
          />
        </Field>

        <Field
          label={expansionCopy.text("Maximum files per submission")}
          htmlFor={FIELD_IDS.maxFiles}
          help={`How many files one submission may hold: between ${MAX_FILES_MIN} and ${MAX_FILES_MAX}. Leave blank to allow the maximum, ${MAX_FILES_MAX}. A reusable link starts again at zero for each submission.`}
          error={errors.maxFiles ?? null}
        >
          <input
            id={FIELD_IDS.maxFiles}
            className="app-form-input"
            type="number"
            inputMode="numeric"
            min={MAX_FILES_MIN}
            max={MAX_FILES_MAX}
            step={1}
            value={state.maxFiles}
            aria-invalid={Boolean(errors.maxFiles)}
            aria-describedby={
              errors.maxFiles ? `${FIELD_IDS.maxFiles}-error` : undefined
            }
            onChange={(e) => {
              const raw = e.target.value;
              onPatch({ maxFiles: raw === "" ? "" : Number(raw) });
            }}
            data-intake-link-max-files
          />
        </Field>
      </div>

      {expansionCopy.text(state.expiryChoice === "custom" ? (
        <Field
          label={expansionCopy.text("Expires in (hours)")}
          htmlFor={FIELD_IDS.expiryHours}
          help={`Between ${EXPIRY_HOURS_MIN} and ${EXPIRY_HOURS_MAX} hours.`}
          error={errors.expiresInHours ?? null}
        >
          <input
            id={FIELD_IDS.expiryHours}
            className="app-form-input"
            type="number"
            inputMode="numeric"
            min={EXPIRY_HOURS_MIN}
            max={EXPIRY_HOURS_MAX}
            step={1}
            value={state.expiresInHours}
            aria-invalid={Boolean(errors.expiresInHours)}
            onChange={(e) =>
              onPatch({ expiresInHours: Number(e.target.value) })
            }
            data-intake-link-expiry-hours
          />
        </Field>
      ) : null)}

      <KindChips<AcceptedKind>
        legend={expansionCopy.text("Accepted file types")}
        selected={state.acceptedKinds}
        error={errors.acceptedKinds ?? null}
        help={expansionCopy.text("Contributors can only upload the types you allow.")}
        onToggle={(value, next) => {
          const set = new Set(state.acceptedKinds);
          if (next) set.add(value);
          else set.delete(value);
          onPatch({
            acceptedKinds: ACCEPTED_KIND_OPTIONS.map((o) => o.value).filter((v) =>
              set.has(v),
            ),
            kindsTouched: true,
          });
        }}
        options={ACCEPTED_KIND_OPTIONS.map((o) => ({
          value: o.value,
          label: o.label,
          hint: o.hint,
          icon: <AcceptedKindIcon icon={o.icon} size={18} />,
        }))}
      />

      <Field
        label={expansionCopy.text("Consent or disclosure text")}
        htmlFor={FIELD_IDS.consent}
        help={expansionCopy.text("Optional. Shown to the contributor before they upload.")}
        error={errors.consentText ?? null}
      >
        <textarea
          id={FIELD_IDS.consent}
          className="app-form-input"
          rows={3}
          value={state.consentText}
          maxLength={CONSENT_TEXT_MAX}
          onChange={(e) =>
            onPatch({ consentText: e.target.value.slice(0, CONSENT_TEXT_MAX) })
          }
          data-intake-link-consent
        />
      </Field>
    </>
  );
}

// ===========================================================================
// Step 4 — Review
// ===========================================================================

function ReviewGroup({
  title,
  rows,
}: {
  title: string;
  rows: ReadonlyArray<[string, React.ReactNode]>;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <section data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="ilk-review__group">
      <h3 className="ilk-review__title">{title}</h3>
      <dl className="ilk-facts">
        {expansionCopy.text(rows.map(([label, value]) => (
          <React.Fragment key={label}>
            <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(label)}</dt>
            <dd>{value}</dd>
          </React.Fragment>
        )))}
      </dl>
    </section>
  );
}

export function StepReview({
  state,
  transport,
  workspaceName,
  templates,
}: StepProps) {
  const expansionCopy = useExpansionCopy();
  const purpose = findRequestPurpose(state.purposeSlug);
  const template = templates.find((t) => t.slug === state.purposeSlug);
  const expiresAt = expiryFromHours(state.expiresInHours);
  const requires = requiredRecipientField(state.channel);
  const recipientTarget =
    requires === "email"
      ? state.recipientEmail.trim()
      : requires === "phone"
        ? state.recipientPhone.trim()
        : "";

  const locationOption = INTAKE_LINK_LOCATION_POLICY_OPTIONS.find(
    (o) => o.value === state.locationPolicy,
  );

  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="ilk-review">
      <ReviewGroup
        title={expansionCopy.text("Request")}
        rows={[
          ["Asking for", purpose?.label ?? template?.name ?? state.purposeSlug],
          ["Link type", intakeModeLabel(state.intakeMode)],
          [
            "Recipient label",
            state.recipientLabel.trim() || "— none —",
          ],
        ]}
      />

      <ReviewGroup
        title={expansionCopy.text("Delivery")}
        rows={[
          ["Channel", channelLabel(state.channel)],
          [
            "Goes to",
            <span className="ilk-ltr" key="target">
              {recipientTarget || expansionCopy.text("You share the link yourself")}
            </span>,
          ],
          [
            "Appears from",
            state.senderMode === "CUSTOM"
              ? `${state.senderName.trim()} via PROOVRA`
              : state.senderMode === "WORKSPACE"
                ? `${workspaceName} via PROOVRA`
                : "PROOVRA",
          ],
        ]}
      />

      <ReviewGroup
        title={expansionCopy.text("Collection rules")}
        rows={[
          [
            "Expires",
            <span className="ilk-ltr" key="exp">
              {formatUserDateTime(expiresAt)}
            </span>,
          ],
          [
            "Maximum files",
            state.maxFiles === ""
              ? `${MAX_FILES_MAX} per submission (the maximum)`
              : `${state.maxFiles} per submission`,
          ],
          [
            "Accepted types",
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-chip-row" key="kinds">
              {expansionCopy.text(state.acceptedKinds.map((k) => (
                <AppStatusBadge tone="slate" key={k}>
                  {expansionCopy.text(ACCEPTED_KIND_OPTIONS.find((o) => o.value === k)?.label ?? k)}
                </AppStatusBadge>
              )))}
            </span>,
          ],
          ["Location", locationOption?.title ?? state.locationPolicy],
          [
            "Consent text",
            state.consentText.trim() ? state.consentText.trim() : "— none —",
          ],
        ]}
      />

      {expansionCopy.text(state.channel === "MANUAL" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-alert" data-intake-link-preview-manual="true">{expansionCopy.text("No message is sent for a copy-link request. The secure link is shown once, immediately after you create it.")}</p>
      ) : (
        <MessagePreview
          channel={state.channel as PreviewChannel}
          senderMode={state.senderMode}
          senderName={state.senderName}
          workspaceName={workspaceName}
          requestTypeSlug={state.purposeSlug}
          recipientLabel={state.recipientLabel}
          recipientTarget={recipientTarget}
          expiresAt={expiresAt}
          transport={transport}
        />
      ))}
    </div>
  );
}
