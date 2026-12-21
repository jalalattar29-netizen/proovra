"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

type ReviewerAuditItem = {
  id: string;
  eventType: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  actor: {
    id: string;
    email: string | null;
    displayName: string | null;
  } | null;
};

export function ReviewerAuditTrailSection({
  items,
  formatDateTime,
}: {
  items: ReviewerAuditItem[];
  formatDateTime: (value: string | null | undefined) => string;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      id="access"
      className="evidence-detail-review-section"
      data-evidence-section="reviewer-audit"
    >
      <div className="evidence-detail-review-head">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-head__title">{expansionCopy.text("Workspace review activity")}</h2>
        {expansionCopy.text(items.length > 0 ? (
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-head__count">
            {items.length}{expansionCopy.text(" recorded")}</span>
        ) : null)}
      </div>

      {/* Upright, not italic: this is an operational boundary statement, and
          it is deliberately NOT the Custody timeline. Reviewer audit records
          workspace review actions only. */}
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-note">{expansionCopy.text("Reviewer audit is separate from forensic custody and records workspace review actions only.")}</p>

      {items.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-note" data-evidence-audit-empty>{expansionCopy.text("No reviewer audit activity recorded yet.")}</p>
      ) : (
        <ul className="evidence-detail-audit-list">
          {items.map((item) => (
            <li key={item.id} className="evidence-detail-audit-row">
              <span className="evidence-detail-audit-row__marker" aria-hidden="true" />
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-audit-row__label">
                {expansionCopy.text(item.eventType.replace(/_/g, " "))}
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-audit-row__actor">
                  {item.actor?.displayName || item.actor?.email || expansionCopy.text("Workspace user")}
                  {expansionCopy.text(item.metadata && Object.keys(item.metadata).length > 0
                    ? " • metadata recorded"
                    : "")}
                </span>
              </span>
              <span className="evidence-detail-audit-row__time">
                {formatDateTime(item.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
