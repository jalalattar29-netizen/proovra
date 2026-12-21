"use client";
import { useIntakeVerifyCopy as useExpansionCopy } from "../../../../lib/intake-verify-copy/use-intake-verify-copy";

/**
 * Intake links — delivery history for one link.
 *
 * Reads `GET /v1/communications/messages?relatedIntakeLinkId=…` and offers the
 * ONE resend the backend actually supports without the raw token:
 * `POST /v1/communications/messages/:id/retry`, which re-drives an attempt the
 * provider already has. There is deliberately no "resend" that composes a new
 * message from a row — the secure token is unrecoverable after creation, so
 * such a button could not do what it says.
 */

import * as React from "react";

import { AppStatusBadge } from "../../../../components/app-primitives/AppStatusBadge";
import { apiFetch } from "../../../../lib/api";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import {
  channelLabel,
  providerErrorCodeLabel,
  DELIVERY_STATE_VOCABULARY,
} from "../../../../lib/intake-links/vocabulary";
import { getDeliveryState } from "../../../../lib/intake-links/state-model";
import type { CommunicationMessageRow } from "../_lib/types";
import { describeRelativeTime } from "../_lib/rowModel";
import { Drawer } from "./Drawer";
import { IconSpinner } from "./icons";

export function DeliveryHistoryDrawer({
  linkId,
  teamId,
  onClose,
}: {
  linkId: string;
  teamId: string;
  onClose: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [rows, setRows] = React.useState<CommunicationMessageRow[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [retryBusy, setRetryBusy] = React.useState<string | null>(null);

  const reload = React.useCallback(async () => {
    setError(null);
    try {
      const res = (await apiFetch(
        `/v1/communications/messages?teamId=${encodeURIComponent(teamId)}&relatedIntakeLinkId=${encodeURIComponent(linkId)}&limit=50`,
        { method: "GET" },
      )) as { messages: CommunicationMessageRow[] };
      setRows(res.messages ?? []);
    } catch (err) {
      setError(
        toSafeUserError(err, {
          message: "Couldn't load delivery history.",
        }).message,
      );
      setRows([]);
    }
  }, [linkId, teamId]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  async function retry(messageId: string) {
    if (retryBusy) return;
    setRetryBusy(messageId);
    setError(null);
    try {
      await apiFetch(
        `/v1/communications/messages/${encodeURIComponent(messageId)}/retry`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ teamId }),
        },
      );
      await reload();
    } catch (err) {
      setError(toSafeUserError(err, { message: "Retry failed." }).message);
    } finally {
      setRetryBusy(null);
    }
  }

  return (
    <Drawer
      title={expansionCopy.text("Delivery history")}
      onClose={onClose}
      testId="intake-link-delivery-drawer"
    >
      {expansionCopy.text(error ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-alert app-alert--danger" role="alert">
          {expansionCopy.text(error)}
        </p>
      ) : null)}

      {expansionCopy.text(rows === null ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note" aria-busy="true">{expansionCopy.text("Loading delivery history…")}</p>
      ) : rows.length === 0 ? (
        <div className="app-empty">
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Nothing sent yet")}</strong>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Email, SMS and WhatsApp attempts for this link will appear here as soon as one is made.")}</p>
        </div>
      ) : (
        <ul className="ilk-history" data-intake-link-delivery-list>
          {expansionCopy.text(rows.map((r) => {
            const state = getDeliveryState({
              latestStatus: r.status,
              latestFailedAtUtc: r.failedAtUtc,
            });
            const vocab = DELIVERY_STATE_VOCABULARY[state];
            // PRO-I1-05 — Retry only where the server says a retry can succeed;
            // an older API without the field keeps the status rule.
            const canRetry =
              typeof r.retryable === "boolean"
                ? r.retryable
                : r.status === "RETRY_SCHEDULED" ||
                  r.status === "FAILED" ||
                  r.status === "UNDELIVERED";
            const reissueRequired = r.reissueRequired === true;
            return (
              <li
                key={r.id}
                className="ilk-history__item"
                data-delivery-row={r.id}
                data-delivery-status={r.status}
                data-delivery-channel={r.channel}
              >
                <div className="ilk-history__head">
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-chip">{expansionCopy.text(channelLabel(r.channel))}</span>
                  <AppStatusBadge tone={vocab.tone} fill="solid" title={vocab.explanation}>
                    {expansionCopy.text(vocab.label)}
                  </AppStatusBadge>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-table__muted ilk-relative">
                    {expansionCopy.text(describeRelativeTime(r.createdAt))}
                  </span>
                </div>
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note">{expansionCopy.text("To ")}<span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-ltr">{expansionCopy.text(r.recipientPreview ?? "—")}</span>{expansionCopy.text(" ")}{expansionCopy.text("· attempt ")}{r.attemptCount}
                </p>
                {expansionCopy.text(r.errorCode ? (
                  <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-alert app-alert--danger">
                    {expansionCopy.text(providerErrorCodeLabel(r.errorCode))}
                  </p>
                ) : null)}
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note">
                  {expansionCopy.text([
                    r.sentAtUtc ? `Sent ${describeRelativeTime(r.sentAtUtc)}` : "",
                    r.deliveredAtUtc
                      ? `Delivered ${describeRelativeTime(r.deliveredAtUtc)}`
                      : "",
                    r.failedAtUtc
                      ? `Failed ${describeRelativeTime(r.failedAtUtc)}`
                      : "",
                    r.nextAttemptAtUtc
                      ? `Next retry ${describeRelativeTime(r.nextAttemptAtUtc)}`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") || "No provider timestamps recorded.")}
                </p>
                {expansionCopy.text(reissueRequired ? (
                  <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note" data-delivery-reissue={r.id}>{expansionCopy.text("This message carried the secure link, which cannot be sent again. To send a working link, disable this link and create a new one.")}</p>
                ) : null)}
                {expansionCopy.text(canRetry ? (
                  <div>
                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      type="button"
                      className="app-secondary-action"
                      onClick={() => void retry(r.id)}
                      disabled={retryBusy !== null}
                      aria-busy={retryBusy === r.id || undefined}
                      data-delivery-retry={r.id}
                    >
                      {expansionCopy.text(retryBusy === r.id ? (
                        <>
                          <IconSpinner size={14} />
                          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Retrying…")}</span>
                        </>
                      ) : (
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Retry now")}</span>
                      ))}
                    </button>
                  </div>
                ) : null)}
              </li>
            );
          }))}
        </ul>
      ))}
    </Drawer>
  );
}

export default DeliveryHistoryDrawer;
