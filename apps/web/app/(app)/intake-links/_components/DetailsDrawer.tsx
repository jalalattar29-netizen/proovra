"use client";
import { useIntakeVerifyCopy as useExpansionCopy } from "../../../../lib/intake-verify-copy/use-intake-verify-copy";

/**
 * Intake links — the link details drawer.
 *
 * The Inspector for one link. It reads the SAME row model as the table and the
 * cards, so a state named "Link disabled" in the list is never called
 * "REVOKED" here. Technical identifiers keep their own direction so they stay
 * readable when the surface is mirrored.
 */

import * as React from "react";

import { AppStatusBadge } from "../../../../components/app-primitives/AppStatusBadge";
import { formatUserDateTime } from "../../../../lib/date";
import { intakeModeLabel } from "../../../../lib/intake-links/vocabulary";
import type { IntakeLinkListItem } from "../_lib/types";
import { buildRowModel } from "../_lib/rowModel";
import { Drawer } from "./Drawer";

function TimelineRow({ label, iso }: { label: string; iso: string | null }) {
  const expansionCopy = useExpansionCopy();
  return (
    <li data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="ilk-timeline__row">
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-timeline__label">{expansionCopy.text(label)}</span>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-ltr">{expansionCopy.text(iso ? formatUserDateTime(iso) : "—")}</span>
    </li>
  );
}

export function DetailsDrawer({
  item,
  onClose,
  onOpenDelivery,
  onOpenSubmissions,
  onDisable,
  onArchive,
  archivePending,
  now,
}: {
  item: IntakeLinkListItem;
  onClose: () => void;
  onOpenDelivery: () => void;
  onOpenSubmissions: () => void;
  onDisable: () => void;
  onArchive: () => void;
  archivePending: boolean;
  now?: number;
}) {
  const expansionCopy = useExpansionCopy();
  const row = React.useMemo(() => buildRowModel(item, now), [item, now]);
  const { link, delivery, activity } = item;

  return (
    <Drawer
      title={row.requestName}
      subtitle={
        <>{expansionCopy.text("Link ID ")}<span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-ltr">{link.id.slice(0, 8)}{expansionCopy.text("…")}</span>
        </>
      }
      onClose={onClose}
      testId="intake-links-details-drawer"
    >
      <section className="ilk-drawer__section" data-intake-links-details-overview>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-drawer__section-title">{expansionCopy.text("Overview")}</h3>
        <div className="ilk-status__line">
          <AppStatusBadge
            tone={row.lifecycleVocab.tone}
            fill="solid"
            data-intake-links-details-link-state={row.lifecycle}
          >
            {expansionCopy.text(row.lifecycleVocab.label)}
          </AppStatusBadge>
          <AppStatusBadge
            tone={row.activityVocab.tone}
            fill="solid"
            data-intake-links-details-session-state={row.activity}
          >
            {expansionCopy.text(row.activityVocab.label)}
          </AppStatusBadge>
        </div>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note">{expansionCopy.text(row.lifecycleVocab.explanation)}</p>
        <dl className="ilk-facts">
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Request")}</dt>
          <dd>
            {row.requestName}{expansionCopy.text(" ")}
            <span className="ilk-ltr app-table__muted">
              {link.workflowTemplateSlug}
            </span>
          </dd>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Link type")}</dt>
          <dd>{expansionCopy.text(intakeModeLabel(link.intakeMode))}</dd>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Customer ID")}</dt>
          <dd className="ilk-ltr">
            {expansionCopy.text(row.customerId ?? <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-empty">{expansionCopy.text("Not set")}</span>)}
          </dd>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Recipient")}</dt>
          <dd>
            {expansionCopy.text(row.recipientIsPlaceholder ? (
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-empty">{expansionCopy.text("No recipient")}</span>
            ) : (
              <div className="ilk-recipient">
                {expansionCopy.text(row.recipientName ? (
                  <span className="ilk-recipient__name">{row.recipientName}</span>
                ) : null)}
                {expansionCopy.text(row.recipientEmail ? (
                  <span className="ilk-recipient__line ilk-ltr">
                    {row.recipientEmail}
                  </span>
                ) : null)}
                {expansionCopy.text(row.recipientPhone ? (
                  <span className="ilk-recipient__line ilk-ltr">
                    {row.recipientPhone}
                  </span>
                ) : null)}
              </div>
            ))}
          </dd>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Channel")}</dt>
          <dd>{expansionCopy.text(row.channelLabel)}</dd>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Submissions used")}</dt>
          <dd>
            {link.usedCount}{expansionCopy.text(" of ")}{link.maxUses}
          </dd>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Created")}</dt>
          <dd className="ilk-ltr">{formatUserDateTime(link.createdAt)}</dd>
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(row.expiryState === "expired" ? "Expired" : "Expires")}</dt>
          <dd className="ilk-ltr">{row.expiryAbsolute}</dd>
          {expansionCopy.text(link.revokedAtUtc ? (
            <>
              <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Disabled")}</dt>
              <dd className="ilk-ltr">
                {formatUserDateTime(link.revokedAtUtc)}
                {expansionCopy.text(link.revokedReason ? ` · ${link.revokedReason}` : "")}
              </dd>
            </>
          ) : null)}
          {expansionCopy.text(link.archivedAtUtc ? (
            <>
              <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Archived")}</dt>
              <dd className="ilk-ltr">
                {formatUserDateTime(link.archivedAtUtc)}
              </dd>
            </>
          ) : null)}
        </dl>
      </section>

      <section className="ilk-drawer__section" data-intake-links-details-delivery>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-drawer__section-title">{expansionCopy.text("Delivery")}</h3>
        {expansionCopy.text(row.hasDeliveryHistory ? (
          <>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note">
              {expansionCopy.text(row.deliveryVocab.label)}{expansionCopy.text(" via ")}{expansionCopy.text(row.channelLabel)}{expansionCopy.text(" ·")}{expansionCopy.text(" ")}
              {expansionCopy.text(row.deliveryVocab.explanation)}
            </p>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note">
              {delivery.attemptCount}{expansionCopy.text(" attempt")}{expansionCopy.text(delivery.attemptCount === 1 ? "" : "s")}{expansionCopy.text(" across")}{expansionCopy.text(" ")}
              {delivery.channelsAttempted.length}{expansionCopy.text(" channel")}{expansionCopy.text(delivery.channelsAttempted.length === 1 ? "" : "s")}{expansionCopy.text(".")}</p>
            <div>
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                type="button"
                className="app-secondary-action"
                onClick={onOpenDelivery}
              >{expansionCopy.text("Open delivery history")}</button>
            </div>
          </>
        ) : (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note">{expansionCopy.text("Nothing has been sent for this link — it is shared manually.")}</p>
        ))}
      </section>

      <section className="ilk-drawer__section" data-intake-links-details-activity>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-drawer__section-title">{expansionCopy.text("Activity")}</h3>
        <ul className="ilk-timeline">
          <TimelineRow label={expansionCopy.text("Created")} iso={link.createdAt} />
          <TimelineRow
            label={expansionCopy.text("Sent")}
            iso={delivery.latestSentAtUtc ?? delivery.latestAtUtc}
          />
          <TimelineRow label={expansionCopy.text("Opened")} iso={activity.firstOpenedAtUtc} />
          <TimelineRow label={expansionCopy.text("Upload started")} iso={activity.firstStartedAtUtc} />
          <TimelineRow label={expansionCopy.text("Submitted")} iso={activity.firstSubmittedAtUtc} />
          {expansionCopy.text(link.revokedAtUtc ? (
            <TimelineRow label={expansionCopy.text("Disabled")} iso={link.revokedAtUtc} />
          ) : null)}
          {expansionCopy.text(link.archivedAtUtc ? (
            <TimelineRow label={expansionCopy.text("Archived")} iso={link.archivedAtUtc} />
          ) : null)}
        </ul>
      </section>

      <section
        className="ilk-drawer__section"
        data-intake-links-details-submissions
      >
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-drawer__section-title">{expansionCopy.text("Submissions")}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note">
          {activity.sessionsSubmitted}{expansionCopy.text(" submitted · ")}{row.inProgressCount}{expansionCopy.text(" in progress · ")}{activity.evidenceCount}{expansionCopy.text(" evidence ")}{expansionCopy.plural("record", activity.evidenceCount === 1)}{expansionCopy.text(" produced.")}</p>
        {expansionCopy.text(row.hasSessions ? (
          <div>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={onOpenSubmissions}
            >{expansionCopy.text("View submissions")}</button>
          </div>
        ) : null)}
      </section>

      <section className="ilk-drawer__section" data-intake-links-details-safety>
        <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-drawer__section-title">{expansionCopy.text("Access")}</h3>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note">{expansionCopy.text("The secure link is shown once, immediately after creation, and is never stored or shown again. Contributors submit files without accessing this workspace.")}</p>
        <div className="ilk-card__foot">
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-secondary-action"
            onClick={onArchive}
            disabled={archivePending}
            aria-busy={archivePending || undefined}
            data-intake-links-details-archive
          >
            {expansionCopy.text(archivePending
              ? "Working…"
              : row.canUnarchive
                ? "Restore from archive"
                : "Archive")}
          </button>
          {expansionCopy.text(row.canDisable ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-danger-action"
              onClick={onDisable}
              data-intake-links-details-revoke
            >{expansionCopy.text("Disable link")}</button>
          ) : null)}
        </div>
        {expansionCopy.text(row.canDisable ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note">{expansionCopy.text("Disabling refuses everyone holding the link. It cannot be undone.")}</p>
        ) : null)}
      </section>
    </Drawer>
  );
}

export default DetailsDrawer;
