/**
 * ProovraSystemState — the ONE canonical full-surface system-state
 * primitive for PROOVRA (2026-07-21 rebuild).
 *
 * Replaces the old centered-card `ProovraErrorState` and every bespoke
 * error / denial / recovery idiom (route-error red panels, the legacy
 * dark gate cards, the command-center `cc-page` denial chrome, and the
 * ad-hoc invite/token states). ONE visual language for both public and
 * authenticated contexts — only the recovery ACTIONS and whether the
 * App Shell stays mounted differ by context.
 *
 * Composition (deliberately NOT a floating card):
 *   - restrained line symbol (state-specific, ~48px, currentColor, no
 *     filled circle, no decoration);
 *   - quiet status label (e.g. "ERROR · 404");
 *   - strong H1;
 *   - concise message;
 *   - optional context line;
 *   - one primary + one secondary + one quiet text action;
 *   - optional support reference (via ProovraSupportReference).
 *
 * Fully self-contained inline styles (fluid clamp() typography, no
 * globals.css dependency) so it also works inside `app/global-error.tsx`,
 * which replaces the root layout and has no app CSS.
 */

import { feedbackAction, germanFeedback } from "../../lib/feedback/german-feedback";
import { useMainLandmarkOwned } from "../navigation/MainLandmarkContext";
import { useOptionalLocale } from "../../lib/locale-context";
import { useSharedUiCopy } from "../../lib/use-shared-ui-copy";
import type { CSSProperties, ReactNode } from "react";

import { FEEDBACK_SURFACE } from "./severity";
import { ProovraSupportReference } from "./ProovraSupportReference";
import { SystemStateSymbol } from "./SystemStateSymbol";

export type SystemStateContext = "authenticated" | "public";

/** full-page paints the page canvas; contained sits inside a surface. */
export type SystemStatePresentation = "full-page" | "contained";

/**
 * The restrained semantic accent applied to the SYMBOL only.
 *
 * The composition is deliberately ink-coloured — a state does not become
 * clearer by being loud — so this tints one 40px line glyph and nothing else.
 * Status is always carried by the label and the heading as well, never by
 * colour alone (WCAG 1.4.1).
 *
 * `neutral` is the default and the historical behaviour: every caller that
 * does not pass a tone renders exactly as it did before this prop existed.
 */
export type SystemStateTone = "neutral" | "info" | "success" | "warning" | "error";

export type SystemStateKind =
  | "not-found"
  | "forbidden"
  | "removed"
  | "unavailable"
  | "server-error"
  | "workspace-unavailable"
  | "organization-unavailable"
  | "capability-unavailable"
  | "invitation-expired"
  | "invitation-invalid"
  | "invitation-revoked"
  /**
   * A LIVE invitation, and one just accepted (2026-09-10).
   *
   * Every other kind here describes something that went wrong, because until
   * now every surface that reached this primitive had. The public invitation
   * page needs the same composition — symbol, status label, heading, message,
   * actions — for the states where nothing is wrong at all, and cloning the
   * primitive to get it would have produced a second visual language for the
   * one journey that most needs to look trustworthy.
   */
  | "invitation-ready"
  | "invitation-accepted"
  | "token-expired";

export type SystemStateAction = {
  label: string;
  href?: string;
  onClick?: () => void;
  variant: "primary" | "secondary" | "text";
  /**
   * Opens `href` in a NEW tab (target=_blank + rel=noopener noreferrer)
   * with a visible ↗ cue and an "opens in a new tab" accessible name.
   * Use for PUBLIC destinations reached from an authenticated context
   * (e.g. /support) so the app stays open in the current tab.
   */
  external?: boolean;
  /** Optional stable `data-testid` for e2e / gate identity. */
  testId?: string;
};

type Preset = {
  statusLabel: string;
  title: string;
  message: string;
};

/**
 * Canonical per-kind defaults. Callers override any field; these keep
 * copy consistent across every surface that reaches a given state.
 */
export const SYSTEM_STATE_PRESETS: Record<SystemStateKind, Preset> = {
  "not-found": {
    statusLabel: "Error · 404",
    title: "We couldn't find that page",
    message:
      "The page may have moved, been renamed, or the link may no longer be available.",
  },
  forbidden: {
    statusLabel: "Access · 403",
    title: "You don't have access to this area",
    message:
      "This surface may require additional permissions, a different workspace, or a plan that includes it.",
  },
  removed: {
    statusLabel: "Removed · 410",
    title: "This resource is no longer available",
    message:
      "The record was removed or archived. Nothing else in your workspace was affected.",
  },
  unavailable: {
    statusLabel: "Unavailable",
    title: "This area isn't available right now",
    message:
      "The feature is temporarily unavailable. Your evidence data has not been changed.",
  },
  "server-error": {
    statusLabel: "Error · 500",
    title: "Something went wrong on our end",
    message:
      "An unexpected error interrupted this page. Your evidence data has not been changed — try again in a moment.",
  },
  "workspace-unavailable": {
    statusLabel: "Workspace",
    title: "This workspace isn't available",
    message:
      "The workspace couldn't be loaded, or this area isn't included in your current workspace. Switch workspaces or set one up to continue.",
  },
  "organization-unavailable": {
    statusLabel: "Organization",
    title: "This organization isn't available",
    message:
      "You may no longer be a member, or the organization was removed. Switch to another workspace to continue.",
  },
  "capability-unavailable": {
    statusLabel: "Access",
    title: "Not available in this workspace",
    message:
      "This surface needs a capability your current workspace doesn't have. Switch workspaces or review your plan.",
  },
  "invitation-expired": {
    statusLabel: "Invitation",
    title: "This invitation has expired",
    message: "Ask an administrator to send a new invitation to continue.",
  },
  "invitation-invalid": {
    statusLabel: "Invitation",
    title: "This invitation is no longer valid",
    message:
      "The link may be incorrect or already used. Ask an administrator for a new invitation.",
  },
  "invitation-revoked": {
    statusLabel: "Invitation",
    title: "This invitation was revoked",
    message:
      "Access for this link was withdrawn. Ask an administrator to send a new invitation.",
  },
  "invitation-ready": {
    statusLabel: "Invitation",
    title: "You've been invited to a workspace",
    message:
      "Review the details below, then continue to accept this invitation.",
  },
  "invitation-accepted": {
    statusLabel: "Invitation",
    title: "Invitation accepted",
    message: "You now have access to this workspace.",
  },
  "token-expired": {
    statusLabel: "Link expired",
    title: "This link has expired",
    message: "For your security, request a fresh link and try again.",
  },
};


export const SYSTEM_STATE_PRESETS_DE: Record<SystemStateKind, Preset> = {
  "not-found": {
    "statusLabel": "Fehler · 404",
    "title": "Diese Seite wurde nicht gefunden",
    "message": "Die Seite wurde möglicherweise verschoben oder umbenannt, oder der Link ist nicht mehr verfügbar."
  },
  "forbidden": {
    "statusLabel": "Zugriff · 403",
    "title": "Sie haben keinen Zugriff auf diesen Bereich",
    "message": "Dieser Bereich erfordert möglicherweise zusätzliche Berechtigungen, einen anderen Arbeitsbereich oder einen Tarif, der ihn umfasst."
  },
  "removed": {
    "statusLabel": "Entfernt · 410",
    "title": "Diese Ressource ist nicht mehr verfügbar",
    "message": "Der Datensatz wurde entfernt oder archiviert. Andere Inhalte Ihres Arbeitsbereichs sind nicht betroffen."
  },
  "unavailable": {
    "statusLabel": "Nicht verfügbar",
    "title": "Dieser Bereich ist derzeit nicht verfügbar",
    "message": "Die Funktion ist vorübergehend nicht verfügbar. Ihre Beweisdaten wurden nicht verändert."
  },
  "server-error": {
    "statusLabel": "Fehler · 500",
    "title": "Auf unserer Seite ist ein Fehler aufgetreten",
    "message": "Ein unerwarteter Fehler hat diese Seite unterbrochen. Ihre Beweisdaten wurden nicht verändert. Versuchen Sie es gleich noch einmal."
  },
  "workspace-unavailable": {
    "statusLabel": "Arbeitsbereich",
    "title": "Dieser Arbeitsbereich ist nicht verfügbar",
    "message": "Der Arbeitsbereich konnte nicht geladen werden, oder dieser Bereich ist in Ihrem aktuellen Arbeitsbereich nicht enthalten. Wechseln Sie den Arbeitsbereich oder richten Sie einen ein, um fortzufahren."
  },
  "organization-unavailable": {
    "statusLabel": "Organisation",
    "title": "Diese Organisation ist nicht verfügbar",
    "message": "Möglicherweise sind Sie nicht mehr Mitglied, oder die Organisation wurde entfernt. Wechseln Sie in einen anderen Arbeitsbereich, um fortzufahren."
  },
  "capability-unavailable": {
    "statusLabel": "Zugriff",
    "title": "In diesem Arbeitsbereich nicht verfügbar",
    "message": "Dieser Bereich benötigt eine Funktion, die Ihr aktueller Arbeitsbereich nicht bietet. Wechseln Sie den Arbeitsbereich oder prüfen Sie Ihren Tarif."
  },
  "invitation-expired": {
    "statusLabel": "Einladung",
    "title": "Diese Einladung ist abgelaufen",
    "message": "Bitten Sie eine administrierende Person, Ihnen eine neue Einladung zu senden."
  },
  "invitation-invalid": {
    "statusLabel": "Einladung",
    "title": "Diese Einladung ist nicht mehr gültig",
    "message": "Der Link ist möglicherweise falsch oder wurde bereits verwendet. Bitten Sie eine administrierende Person um eine neue Einladung."
  },
  "invitation-revoked": {
    "statusLabel": "Einladung",
    "title": "Diese Einladung wurde widerrufen",
    "message": "Der Zugriff über diesen Link wurde entzogen. Bitten Sie eine administrierende Person, eine neue Einladung zu senden."
  },
  "invitation-ready": {
    "statusLabel": "Einladung",
    "title": "Sie wurden in einen Arbeitsbereich eingeladen",
    "message": "Prüfen Sie die folgenden Angaben und fahren Sie anschließend fort, um die Einladung anzunehmen."
  },
  "invitation-accepted": {
    "statusLabel": "Einladung",
    "title": "Einladung angenommen",
    "message": "Sie haben jetzt Zugriff auf diesen Arbeitsbereich."
  },
  "token-expired": {
    "statusLabel": "Link abgelaufen",
    "title": "Dieser Link ist abgelaufen",
    "message": "Fordern Sie zu Ihrer Sicherheit einen neuen Link an und versuchen Sie es erneut."
  }
};

export interface ProovraSystemStateProps {
  kind: SystemStateKind;
  context: SystemStateContext;
  presentation?: SystemStatePresentation;
  /** Overrides the preset title. */
  title?: string;
  /** Overrides the preset message. */
  message?: string;
  /** Overrides the preset status label; pass "" to hide it. */
  statusLabel?: string;
  /** Optional one-line context beneath the message (e.g. surface name). */
  detail?: ReactNode;
  actions?: ReadonlyArray<SystemStateAction>;
  /** Trace / request id — rendered via ProovraSupportReference only. */
  supportReference?: string | null;
  /**
   * Min-height for full-page presentation. Defaults are context-aware:
   * PUBLIC full-page fills the viewport (`100dvh`) so the pearl canvas is
   * full-bleed with no short two-tone band; AUTHENTICATED full-page uses
   * `70vh` because it renders inside the App Shell content area (which is
   * already viewport-minus-chrome) and is transparent, so it never needs
   * to paint the whole screen. Pass an explicit value to override.
   */
  minHeight?: string;
  /** data-testid passthrough. */
  testId?: string;
  /**
   * Restrained accent for the symbol. Defaults to `neutral`, which is the
   * pre-existing ink treatment.
   */
  tone?: SystemStateTone;
  /**
   * Structured content between the message and the actions.
   *
   * `detail` is a single `<p>`, which is right for one line of context and
   * wrong for a definition list — the invitation page has to show workspace,
   * role and invited address as labelled facts. A generic slot keeps that
   * knowledge at the call site instead of teaching this primitive about
   * invitations.
   */
  children?: ReactNode;
}

export function ProovraSystemState({
  kind,
  context,
  presentation = "full-page",
  title,
  message,
  statusLabel,
  detail,
  actions = [],
  supportReference,
  minHeight,
  testId,
  tone = "neutral",
  children,
}: ProovraSystemStateProps) {
  const locale = useOptionalLocale();
  const sharedCopy = useSharedUiCopy();
  const preset = (locale === "de" ? SYSTEM_STATE_PRESETS_DE : SYSTEM_STATE_PRESETS)[kind];
  const translated = germanFeedback(locale, title, message);
  const resolvedTitle = translated?.title ?? title ?? preset.title;
  const resolvedMessage = translated?.message ?? message ?? preset.message;
  const resolvedLabel = statusLabel ?? preset.statusLabel;
  const mainOwned = useMainLandmarkOwned();
  const isFull = presentation === "full-page";
  // Context-aware default height (see prop docs): public fills the viewport
  // for a full-bleed pearl canvas; authenticated stays 70vh inside the shell.
  const effectiveMinHeight =
    minHeight ?? (context === "public" ? "100dvh" : "70vh");

  // Horizontal inset — PUBLIC full-page renders against the whole viewport,
  // so it takes a larger (capped) inset to compose the canvas; AUTHENTICATED
  // full-page renders inside the App Shell content area (already offset by
  // the sidebar), so it takes only a modest inset and aligns to the content
  // grid — never re-computing the sidebar offset from the full browser width.
  // Public: a `vw − offset` term so mobile stays a tight, safe ~22px gutter
  // while wide screens still open to a composed inset (≈130px @1280, ≈150px
  // @1440, ≈206px @1920) that then caps at 220px on ultrawide — never a
  // marooned, centre-floated island. Authenticated: a modest inset only,
  // since the App Shell already offsets the content past the sidebar.
  const fullInline =
    context === "public"
      ? "clamp(20px, calc(12vw - 24px), 220px)"
      : "clamp(20px, 4vw, 64px)";

  const wrap: CSSProperties = isFull
    ? {
        ...regionBase,
        minHeight: effectiveMinHeight,
        // Upper-middle placement (~32–40% down): anchor to the top with a
        // bounded, viewport-scaled top inset instead of dead-centre. Never
        // marooned centre on ultrawide; never top-heavy.
        alignItems: "flex-start",
        justifyContent: "flex-start",
        padding: `clamp(48px, 18vh, 210px) ${fullInline} clamp(40px, 8vh, 96px)`,
        // Public carries the pearl surface; authenticated lets the App Shell
        // canvas show through (transparent).
        background: context === "public" ? FEEDBACK_SURFACE.pearl : "transparent",
      }
    : {
        ...regionBase,
        minHeight: undefined,
        alignItems: "flex-start",
        justifyContent: "flex-start",
        padding: "clamp(24px, 4vw, 48px) 0",
      };

  const column: CSSProperties = { ...columnBase, maxWidth: isFull ? 840 : 720 };
  const symbol: CSSProperties = {
    ...symbolBase,
    marginBottom: isFull ? "clamp(18px, 2.2vw, 26px)" : 16,
  };
  const titleS = isFull ? titleFullStyle : titleContainedStyle;
  const messageS = isFull ? messageFullStyle : messageContainedStyle;
  const actionsRow: CSSProperties = {
    ...actionsRowBase,
    marginTop: isFull ? "clamp(26px, 3vw, 36px)" : "clamp(18px, 2vw, 22px)",
  };

  return (
    // Standalone full-page states supply a landmark; in-shell states inherit it.
    <div
      style={wrap}
      role={isFull && !mainOwned ? "main" : undefined}
      data-proovra-system-state
      data-system-state-kind={kind}
      data-system-state-context={context}
      data-system-state-presentation={presentation}
      data-system-state-tone={tone}
      data-testid={testId}
    >
      <div style={column}>
        <span
          aria-hidden
          style={
            tone === "neutral" ? symbol : { ...symbol, color: TONE_INK[tone] }
          }
        >
          <SystemStateSymbol kind={kind} size={isFull ? 54 : 40} />
        </span>

        {resolvedLabel ? <span style={labelStyle}>{resolvedLabel}</span> : null}

        <h1 style={titleS}>{resolvedTitle}</h1>
        <p style={messageS}>{resolvedMessage}</p>
        {detail ? <p style={detailStyle}>{detail}</p> : null}
        {children}

        {actions.length > 0 ? (
          <div style={actionsRow} data-system-state-actions>
            {actions.map((a) => renderAction(translated ? { ...a, label: feedbackAction(a.label) } : a, isFull, sharedCopy.opensNewTab, locale === "de"))}
          </div>
        ) : null}

        {supportReference ? (
          <div style={{ marginTop: isFull ? 24 : 18 }}>
            <ProovraSupportReference reference={supportReference} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function renderAction(a: SystemStateAction, big: boolean, opensNewTab: string, wrapLabel = false) {
  const base: CSSProperties = { ...(big ? btnBaseLarge : btnBase), ...(wrapLabel ? { whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: "100%", minWidth: 0, height: "auto", minHeight: big ? 46 : 44, padding: big ? "12px 22px" : "12px 18px", textAlign: "center" } : {}) };
  const style =
    a.variant === "primary"
      ? { ...base, ...primaryBtnColors }
      : a.variant === "secondary"
        ? { ...base, ...secondaryBtnColors }
        : { ...base, ...textBtnColors, padding: "0 6px" };

  if (a.href) {
    const externalProps = a.external
      ? {
          target: "_blank",
          rel: "noopener noreferrer",
          "aria-label": `${a.label} — ${opensNewTab}`,
        }
      : {};
    return (
      <a
        key={a.label}
        href={a.href}
        {...externalProps}
        style={style}
        data-system-state-action
        data-testid={a.testId}
      >
        {a.label}
        {a.external ? (
          <span aria-hidden="true" style={{ marginInlineStart: 5 }}>
            ↗
          </span>
        ) : null}
      </a>
    );
  }
  return (
    <button
      key={a.label}
      type="button"
      onClick={a.onClick}
      style={style}
      data-system-state-action
      data-testid={a.testId}
    >
      {a.label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Styles — fluid, tokenized, self-contained (works without globals.css).
// ---------------------------------------------------------------------------

const regionBase: CSSProperties = {
  display: "flex",
  width: "100%",
  boxSizing: "border-box",
  fontFamily:
    "var(--font-jakarta), -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
};

const columnBase: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  // LOGICAL, not physical (2026-09-10). `textAlign: "left"` does not mirror
  // under `dir="rtl"`, and the root layout sets `dir` from the locale — so
  // every Arabic reader of every one of this primitive's surfaces got a
  // left-aligned column inside a right-to-left page. `start` is identical in
  // LTR and correct in RTL.
  textAlign: "start",
  width: "100%",
};

const symbolBase: CSSProperties = {
  display: "inline-flex",
  color: FEEDBACK_SURFACE.inkSubtle,
};

/**
 * THE ONLY AA FAILURE LEFT ON ANY OF THE 47 ROUTES, AND IT WAS THIS EYEBROW.
 *
 * Measured on
 * `/admin/platform/runbooks/:slug`, the console's not-found state: "Error ·
 * 404" at 12px, rgb(100,116,139) on rgb(243,244,241) — 4.31:1, against the
 * 4.5:1 WCAG AA needs for small text.
 *
 * `inkSubtle` is #64748B, which is 4.76:1 on pure white and 4.31:1 on this
 * component's off-white ground. That is the same value, on the same kind of
 * surface, that this phase already rejected once when raising the console's
 * muted ink: "#64748B was the other candidate and was rejected on the numbers
 * — 4.76:1 on white but 4.32:1 on the muted surface."
 *
 * The eyebrow takes the next tier up rather than a new colour, and the token
 * set is left alone: `inkSubtle` is correct at larger sizes and on white, and
 * darkening it product-wide would change surfaces that already pass. Small
 * uppercase text is the case that needs the extra weight of contrast.
 */
const labelStyle: CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: "0.14em",
  textTransform: "uppercase",
  color: FEEDBACK_SURFACE.inkMuted,
  marginBottom: 10,
};

// Full-page = page-level H1 authority (≈30px mobile → ≈50px desktop).
const titleFullStyle: CSSProperties = {
  margin: 0,
  fontSize: "clamp(1.9rem, 1.2rem + 2.6vw, 3.15rem)",
  fontWeight: 770,
  letterSpacing: "-0.025em",
  lineHeight: 1.1,
  color: FEEDBACK_SURFACE.ink,
};

// Contained = component heading (unchanged, compact).
const titleContainedStyle: CSSProperties = {
  margin: 0,
  fontSize: "clamp(1.35rem, 1.15rem + 0.7vw, 1.7rem)",
  fontWeight: 760,
  letterSpacing: "-0.02em",
  lineHeight: 1.18,
  color: FEEDBACK_SURFACE.ink,
};

const messageFullStyle: CSSProperties = {
  margin: "clamp(14px, 1.6vw, 22px) 0 0 0",
  fontSize: "clamp(1.0625rem, 1rem + 0.4vw, 1.3125rem)",
  lineHeight: 1.6,
  color: FEEDBACK_SURFACE.inkMuted,
  maxWidth: "62ch",
};

const messageContainedStyle: CSSProperties = {
  margin: "clamp(10px, 1.4vw, 14px) 0 0 0",
  fontSize: "clamp(0.95rem, 0.9rem + 0.2vw, 1.0625rem)",
  lineHeight: 1.6,
  color: FEEDBACK_SURFACE.inkMuted,
  maxWidth: "60ch",
};

const detailStyle: CSSProperties = {
  margin: "10px 0 0 0",
  fontSize: "0.9rem",
  lineHeight: 1.55,
  color: FEEDBACK_SURFACE.inkSubtle,
  maxWidth: "60ch",
};

const actionsRowBase: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "clamp(8px, 1vw, 12px)",
};

const btnLayout: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: 10,
  fontWeight: 650,
  textDecoration: "none",
  cursor: "pointer",
  whiteSpace: "nowrap",
  transition: "background 120ms ease, border-color 120ms ease",
};

// Contained buttons — compact.
const btnBase: CSSProperties = {
  ...btnLayout,
  // 44, not 42.
  //
  // Measured on every one of 282 checks in the anonymous role pass: this is
  // the recovery button on the access-denied and not-found states, and for a
  // reader who has just been refused it is frequently the ONLY control on the
  // page. Two pixels under the floor on the one thing left to press.
  height: 44,
  padding: "0 18px",
  fontSize: "0.875rem",
};

// Full-page buttons — larger touch target + presence.
const btnBaseLarge: CSSProperties = {
  ...btnLayout,
  height: 46,
  padding: "0 22px",
  borderRadius: 11,
  fontSize: "0.9375rem",
};

/**
 * One value per tone, and each is a token already used elsewhere in PROOVRA
 * feedback: violet for information and confirmation (the product accent —
 * NOT green, which this journey deliberately does not use), amber for a
 * condition the reader may be able to resolve, red for one they cannot.
 */
const TONE_INK: Record<Exclude<SystemStateTone, "neutral">, string> = {
  info: "#5B3FBF",
  success: "#5B3FBF",
  warning: "#B45309",
  error: "#B3261E",
};

const primaryBtnColors: CSSProperties = {
  background: "linear-gradient(135deg, #0B1F5E 0%, #123B7A 100%)",
  color: "#FFFFFF",
  border: "1px solid #0B1F5E",
  boxShadow: "0 1px 2px rgba(11, 31, 94, 0.18)",
};

const secondaryBtnColors: CSSProperties = {
  background: FEEDBACK_SURFACE.card,
  color: FEEDBACK_SURFACE.ink,
  border: `1px solid ${FEEDBACK_SURFACE.border}`,
};

const textBtnColors: CSSProperties = {
  background: "transparent",
  color: FEEDBACK_SURFACE.inkMuted,
  border: "1px solid transparent",
};
