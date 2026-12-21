"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * Preferences section (Settings IA refactor 2026-07-17).
 *
 * Former `/settings/preferences` page body, unchanged in behavior:
 *   - UI language (canonical PATCH /v1/users/me `locale`; partial
 *     translations are labeled, never presented as finished).
 *   - Account timezone — THE account-level timezone source of truth
 *     (`User.timezone`); digests/quiet hours inherit it unless a
 *     per-workspace notification-schedule override exists (precedence:
 *     override → account timezone → UTC). Evidence/custody/audit
 *     timestamps stay canonical UTC.
 * Save is change-gated with loading/success feedback.
 */

import { useEffect, useState } from "react";

import { supportedLocales, type Locale } from "@proovra/shared";
import { useToast } from "../../../../components/ui";
import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { apiFetch } from "../../../../lib/api";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { useAuth, useLocale } from "../../../providers";
import { usePlatformContext } from "../../../../lib/platform-context";
import {
  detectDeviceTimezone,
  timezoneOptions,
} from "../../../../lib/timezones";

// Translation completeness (packages/shared/src/i18n.ts). All seven dictionaries
// are real translations, and apps/mobile/test/locale-translation-coverage.test.mjs
// fails if one regresses to a stub, but each holds about forty strings. Most of the
// product stays in English, so only English is complete (MOBILE-009).
const COMPLETE_LOCALES: ReadonlySet<string> = new Set(["en"]);

const LOCALE_NAMES: Record<string, string> = {
  en: "English",
  ar: "العربية",
  de: "Deutsch",
  fr: "Français",
  es: "Español",
  tr: "Türkçe",
  ru: "Русский",
};

function localeLabel(lc: string): string {
  const base = LOCALE_NAMES[lc] ?? lc.toUpperCase();
  return COMPLETE_LOCALES.has(lc) ? base : `${base} (partial translation)`;
}

const fieldLabel: React.CSSProperties = {
  margin: "0 0 6px",
  fontSize: 13,
  fontWeight: 700,
  color: "var(--ink-primary, #0f172a)",
};

const muted: React.CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: "var(--ink-secondary, #475569)",
};

export function PreferencesSection() {
  const expansionCopy = useExpansionCopy();
  const { locale, setLocale } = useLocale();
  const { user, updateUser } = useAuth();
  const platformCtx = usePlatformContext();
  const { addToast } = useToast();

  const [selectedLocale, setSelectedLocale] = useState<Locale>(
    supportedLocales.includes(locale as Locale) ? (locale as Locale) : "en",
  );
  const [timezone, setTimezone] = useState(user?.timezone ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTimezone(user?.timezone ?? "");
  }, [user?.timezone]);
  useEffect(() => {
    if (supportedLocales.includes(locale as Locale)) {
      setSelectedLocale(locale as Locale);
    }
  }, [locale]);

  // §6.1 — Save is disabled until something actually changed; the busy
  // flag prevents duplicate submissions.
  const savedLocale = supportedLocales.includes(user?.locale as Locale)
    ? (user?.locale as Locale)
    : "en";
  const savedTimezone = user?.timezone ?? "";
  const dirty =
    selectedLocale !== savedLocale || timezone.trim() !== savedTimezone.trim();

  /**
   * "Use my current timezone" — read the device, then SAVE it.
   *
   * It used to call `setTimezone` and stop, so the box changed and nothing
   * else did: the account timezone was unchanged, the notification pane still
   * showed the old zone, and the value was lost entirely unless the person
   * also noticed the separate Save button. The button's name is a promise
   * about the account, so it writes to the account.
   *
   * Detection failure is REPORTED, never silently swapped for UTC — telling
   * somebody in Damascus that their device is in UTC is worse than telling
   * them the browser would not say.
   */
  const detectTimezone = async () => {
    const tz = detectDeviceTimezone();
    if (!tz) {
      setError("Could not detect your current timezone.");
      return;
    }
    setTimezone(tz);
    await save({ timezoneOverride: tz });
  };

  const save = async (opts?: { timezoneOverride?: string }) => {
    setError(null);
    setBusy(true);
    // The caller may hand us the value directly: React state set in the same
    // tick is not readable here, and "Use my current timezone" must save the
    // zone it just detected rather than the one that was there before.
    const nextTimezone = opts?.timezoneOverride ?? timezone;
    try {
      const res = (await apiFetch("/v1/users/me", {
        method: "PATCH",
        body: JSON.stringify({
          locale: selectedLocale,
          timezone: nextTimezone.trim() || null,
        }),
      })) as {
        user?: { id: string; provider: string; locale?: string | null };
      };
      if (res.user && typeof res.user.id === "string") {
        updateUser(res.user);
        if (res.user.locale) setLocale(res.user.locale as Locale);
      } else {
        setLocale(selectedLocale);
      }
      try {
        await platformCtx.refresh();
      } catch {
        /* non-fatal — local update already applied */
      }
      addToast("Preferences saved", "success");
    } catch (err) {
      setError(
        toSafeUserError(err, {
          message: "Could not save preferences. Please try again.",
        }).message,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={{ display: "grid", gap: 18, maxWidth: 640 }} data-cc-preferences>
      <div data-cc-preferences-language>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={fieldLabel}>{expansionCopy.text("Language")}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("Languages marked “partial translation” fall back to English for untranslated text.")}</p>
        <p style={muted}>{expansionCopy.locale === "de" ? "Die gespeicherte Kontosprache wird für unterstützte E-Mail-Benachrichtigungen verwendet." : "The saved account language is used for supported email notifications."}</p>
        {/* The canonical listbox, not a native <select>. A native option list
            renders the OS popup: it cannot be styled, so Settings would show
            a browser-blue menu while the rest of the authenticated product
            shows the product's own. */}
        <div className="mt-2" data-cc-preferences-locale-select>
          <AppListbox
            value={selectedLocale}
            options={supportedLocales.map((lc) => ({
              value: lc,
              label: localeLabel(lc),
            }))}
            onChange={(next) => setSelectedLocale(next as Locale)}
            ariaLabel={expansionCopy.text("UI language")} wrapValue={expansionCopy.locale === "de"}
          />
        </div>
      </div>

      <div data-cc-preferences-timezone>
        {/*
          A SELECTOR, because "Syria" is a country and "Asia/Damascus" is a
          timezone.

          This was a free-text box asking for an IANA name. People typed the
          place they live, the field took it, and the server stored it — the
          account timezone had no validation at all, so an unusable value sat
          in the column that the digest scheduler inherits from. Both ends are
          fixed: the API now rejects a non-IANA name with the same validator
          the notification schedule has always used, and the control here can
          no longer produce one.
        */}
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={fieldLabel} id="account-timezone-label">{expansionCopy.text("Account timezone")}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("Used for notification digests and quiet hours. Evidence and audit timestamps remain in UTC.")}</p>
        {expansionCopy.text(timezone.trim() === "" ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            style={{ ...muted, marginTop: 6, fontWeight: 600 }}
            data-cc-preferences-tz-fallback
          >{expansionCopy.text("Not set — UTC is currently used as the fallback.")}</p>
        ) : null)}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div style={{ flex: 1, minWidth: 240, maxWidth: 380 }} data-cc-preferences-tz-select>
            <AppListbox
              value={timezone}
              options={timezoneOptions(timezone)}
              onChange={setTimezone}
              ariaLabelledby="account-timezone-label" wrapValue={expansionCopy.locale === "de"}
            />
          </div>
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-secondary-action app-secondary-action--lg"
            onClick={() => void detectTimezone()}
            disabled={busy}
            data-cc-preferences-detect-tz
          >{expansionCopy.text("Use my current timezone")}</button>
        </div>
      </div>

      {expansionCopy.text(error ? (
        <div
          role="alert"
          className="rounded-lg border px-3 py-2 text-[12px]"
          style={{
            borderColor: "rgba(179,38,30,0.35)",
            background: "rgba(179,38,30,0.06)",
            color: "#8f1d16",
          }}
        >
          {expansionCopy.text(error)}
        </div>
      ) : null)}

      {/*
        SAVE — on the canonical Settings action, not the marketing button.

        THE ARTIFACT AND ITS CAUSE. This was
        `<Button variant="secondary">` from `components/ui/Button` — the
        legacy marketing control, which wraps its label in
        `<span style={{display:"inline-flex"}}>`. Because that component
        paints itself with INLINE styles, `settings.css` could only reclaim
        it with `!important` attribute selectors, and the purple group did so
        on both the button AND `[data-cc-preferences-save] *` — every
        descendant, i.e. that label span.

        At rest the two fills agree and nothing shows. The hover rule
        repaints only the BUTTON (`--set-accent-strong`), so the span kept
        `--set-accent`: a differently-coloured, square-cornered rectangle
        exactly the width of "Save preferences", sitting behind the text
        inside the rounded button. The same defect was found and fixed for
        `[data-cc-revoke-others]` — that stylesheet comment says it plainly:
        the button owns its background, its children do not.

        Fixed at the cause on both sides. Here: the canonical
        `set-action set-action--primary`, a plain `<button>` with a text
        child and no inner element to paint, and no inline styling for the
        stylesheet to fight. In `settings.css`: the descendant arms of the
        purple group no longer paint a background.

        Behaviour is untouched — same change-gate (`dirty`), same `busy`
        lock, same `save()`, same `data-cc-preferences-save` hook. Language,
        timezone, auto-detect and the UTC audit semantics are not involved.
      */}
      <div>
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="set-action set-action--primary"
          onClick={() => void save()}
          disabled={busy || !dirty}
          title={expansionCopy.text(!busy && !dirty ? "There are no changes to save." : undefined)}
          aria-busy={busy || undefined}
          data-cc-preferences-save
        >
          {expansionCopy.text(busy ? "Saving…" : "Save preferences")}
        </button>
      </div>
    </div>
  );
}
