"use client";
import { useIntakeVerifyCopy as useExpansionCopy } from "../../../../lib/intake-verify-copy/use-intake-verify-copy";

/**
 * Intake links — the canonical non-content states.
 *
 * One anatomy (`.app-empty`) for every one of them, differentiated by tone and
 * by which action it offers:
 *
 *   loading      skeleton rows inside the real table surface, never "0 links"
 *   refreshing   the table stays, a polite busy line appears above it
 *   empty        no link has ever existed → create, plus quick-start purposes
 *   noMatch      filters excluded everything → clear filters
 *   error        the service failed → retry
 *   restricted   the caller lacks the capability → NO retry, request access
 *   unavailable  the deployment has not enabled intake → who to contact
 *
 * The distinction that matters: a restricted state must not offer a retry
 * button. Retrying a refusal the server will repeat teaches the operator that
 * the product is broken rather than that they need access.
 */

import { identifierLabel } from "@proovra/shared";
import * as React from "react";

import type { SafeUserError } from "../../../../lib/feedback/toSafeUserError";

import {
  REQUEST_PURPOSES,
  type RequestPurpose,
} from "../../../../lib/intake-links/catalog";
import { IconLink, IconPlus, RequestPurposeGlyph } from "./icons";

/** Six of the nine purposes; the wizard offers the full catalog. */
const QUICK_START: ReadonlyArray<RequestPurpose> = REQUEST_PURPOSES.slice(0, 6);

export function LoadingState({ rows = 5 }: { rows?: number }) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-table-surface"
      data-intake-links-loading
      aria-busy="true"
      aria-label={expansionCopy.text("Loading intake links")}
    >
      {expansionCopy.text(Array.from({ length: rows }).map((_, i) => (
        <div className="ilk-skeleton-row" key={i}>
          <div className="app-skeleton ilk-skeleton-bar" data-span="wide" />
          <div className="app-skeleton ilk-skeleton-bar" data-span="mid" />
          <div className="app-skeleton ilk-skeleton-bar" data-span="mid" />
          <div className="app-skeleton ilk-skeleton-bar" data-span="pill" />
        </div>
      )))}
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-visually-hidden">{expansionCopy.text("Loading intake links…")}</span>
    </div>
  );
}

export function RefreshingNotice() {
  const expansionCopy = useExpansionCopy();
  return (
    <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-alert" role="status" data-intake-links-refreshing>{expansionCopy.text("Refreshing intake links…")}</p>
  );
}

export function EmptyState({
  onCreate,
  onPickPurpose,
  canCreate,
}: {
  onCreate: () => void;
  onPickPurpose: (slug: string) => void;
  canCreate: boolean;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-section-stack" data-intake-links-empty="true">
      <div className="app-empty">
        <span className="app-empty__icon">
          <IconLink size={24} />
        </span>
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("No intake links yet")}</strong>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Create a secure upload link to request evidence from someone outside your workspace — a client, a witness, a contractor. They upload without an account and never see your workspace.")}</p>
        {expansionCopy.text(canCreate ? (
          <div className="app-empty__actions">
            <button
              type="button"
              className="app-primary-action"
              onClick={onCreate}
              data-intake-links-empty-create="true"
            >
              <IconPlus size={16} />
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("New intake link")}</span>
            </button>
          </div>
        ) : null)}
      </div>

      {expansionCopy.text(canCreate ? (
        <div className="app-panel" data-intake-links-quick-start>
          <div className="app-panel__head">
            <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-panel__title">{expansionCopy.text("Start from a common request")}</h2>
          </div>
          <div className="app-panel__body">
            <ul className="ilk-choices" data-columns="2">
              {expansionCopy.text(QUICK_START.map((p) => (
                <li key={p.slug}>
                  <button
                    type="button"
                    className="ilk-choice ilk-choice--button"
                    onClick={() => onPickPurpose(p.slug)}
                    data-intake-links-quick-start-tile={p.slug}
                  >
                    <span className="ilk-choice__icon">
                      <RequestPurposeGlyph icon={p.icon} />
                    </span>
                    <span className="ilk-choice__body">
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-choice__title">{expansionCopy.text(p.label)}</span>
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-choice__desc">{expansionCopy.text(p.description)}</span>
                    </span>
                  </button>
                </li>
              )))}
            </ul>
          </div>
        </div>
      ) : null)}
    </div>
  );
}

export function NoMatchState({ onClear }: { onClear: () => void }) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-empty" data-intake-links-no-match="true">
      <span className="app-empty__icon">
        <IconLink size={24} />
      </span>
      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("No intake links match these filters")}</strong>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Every link is still here — the current search and filters just exclude all of them.")}</p>
      <div className="app-empty__actions">
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-secondary-action"
          onClick={onClear}
          data-intake-links-empty-clear
        >{expansionCopy.text("Clear filters")}</button>
      </div>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-empty"
      data-tone="danger"
      data-intake-links-error
      role="alert"
    >
      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Couldn't load intake links")}</strong>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(message)}</p>
      <div className="app-empty__actions">
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={onRetry}>{expansionCopy.text("Try again")}</button>
      </div>
    </div>
  );
}

/**
 * The caller is authenticated but not authorised, or the capability envelope
 * never arrived. Both fail CLOSED to this panel and neither offers a retry.
 */
export function RestrictedState({
  reason,
}: {
  reason: "forbidden" | "no_envelope";
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-empty"
      data-tone="restricted"
      data-intake-links-restricted={reason}
      role="status"
    >
      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("You don't have access to intake links here")}</strong>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
        {expansionCopy.text(reason === "forbidden"
          ? "Managing external intake links needs an admin or owner role in this workspace. Ask a workspace owner to grant access."
          : "Your access for this workspace hasn't been confirmed. Reload the page, or ask a workspace owner to check your role.")}
      </p>
    </div>
  );
}

/** The deployment has not enabled external intake at all. */
export function FeatureUnavailableState() {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-empty"
      data-tone="restricted"
      data-intake-links-feature-disabled
      data-testid="intake-links-feature-disabled"
      role="status"
    >
      {/* Copy approved in the self-serve completion phase and deliberately
          unchanged by this redesign: it names WHO to contact, and it names no
          environment variable. */}
      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Not enabled yet")}</strong>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("External intake links aren't turned on for your account yet. Contact your IT administrator or your PROOVRA support contact to enable this feature for your workspace.")}</p>
    </div>
  );
}

/**
 * A mutation that partly succeeded, or failed after the list already loaded.
 *
 * Renders the ACTION that failed alongside the canonical safe sentence. The
 * sentence always comes from `toSafeUserError` — raw server text never reaches
 * this element — but that helper answers "what should I do", not "what did I
 * just fail to do", so the action name is supplied by the caller.
 */
export function InlineMutationError({
  error,
  onDismiss,
}: {
  error: { action: string; safe: SafeUserError };
  onDismiss: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-alert app-alert--danger"
      role="alert"
      data-intake-links-mutation-error
    >
      <div className="app-panel__head-row">
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-intake-links-mutation-error-title>
            {expansionCopy.text(identifierLabel(error.action))}
          </strong>{expansionCopy.text(" ")}
          {expansionCopy.text(error.safe.message)}
        </span>
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-ghost-action"
          onClick={onDismiss}
          aria-label={expansionCopy.text("Dismiss error")}
        >{expansionCopy.text("Dismiss")}</button>
      </div>
    </div>
  );
}
