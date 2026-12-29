"use client";
import { confirmationText } from "../../../../../lib/confirmation-copy";
import { filterOptionLabel } from "../../../../../lib/filter-option-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../lib/evidence-copy/use-evidence-copy";

import { evidenceRecordStatusLabel } from "@proovra/shared";
import { Unlink } from "lucide-react";
import { useState } from "react";
import { useConfirmAction } from "../../../../../components/ui/ConfirmActionModal";
import { AppListbox } from "../../../../../components/app-primitives";
import { apiFetch } from "../../../../../lib/api";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";

/** The relationship types the API accepts (EvidenceRelationshipType). */
export const RELATIONSHIP_TYPES = [
  "RELATED",
  "SUPPORTS",
  "DUPLICATE_OF",
  "DERIVED_FROM",
  "SAME_INCIDENT",
  "CONTRADICTS",
  "REPLACES",
  "REFERENCES",
] as const;

/** EP-0389 — the sentence for a refused relationship edit, from the API's answer. */
export function relationshipEditRefusal(err: unknown): string {
  const e = err as { statusCode?: number; code?: string } | null;
  if (e?.statusCode === 404) {
    return "This relationship is no longer available to you from this record. Nothing was changed.";
  }
  if (e?.statusCode === 403) {
    return "Your role does not include editing relationships on this record. Nothing was changed.";
  }
  if (e?.statusCode === 409) {
    return toSafeUserError(err, {
      message: "This record cannot be changed in its current state (for example, it is in trash). Nothing was changed.",
    }).message;
  }
  return toSafeUserError(err, { message: "The relationship could not be updated." }).message;
}

type RelationshipItem = {
  id: string;
  relationshipType: string;
  note: string | null;
  direction: "outbound" | "inbound";
  linkedEvidence: {
    id: string;
    title: string;
    status: string;
  };
};

type LinkedCase = {
  caseId: string;
  caseName: string | null;
  role: string;
  linkedAtUtc: string;
};

export function EvidenceRelationshipsSection({
  caseName,
  cases,
  onRemoveLinkedCase,
  relatedEvidenceCount,
  multipart,
  itemCount,
  note,
  items,
  actionBusy,
  canManageRelationships = true,
  onAssignCase,
  onRemoveCase,
  onOpenRelationshipEditor,
  onOpenLinkedEvidence,
  // Phase 2.1 — surfaces `DELETE /v1/evidence/:id/relationships/:relId`
  // which already existed in the backend but had no UI affordance.
  // Optional so parents that don't yet wire it continue to render
  // without the Remove button.
  onRemoveRelationship,
  evidenceId,
  onRelationshipEdited,
}: {
  /**
   * EP-0389 — with both of these, each relationship offers Edit (type and
   * note) through PATCH /v1/evidence/:id/relationships/:relationshipId, on the
   * same `canManageRelationships` answer as Remove. The API decides the rest
   * (update_metadata on this record, the link's open end, an open record).
   */
  evidenceId?: string;
  onRelationshipEdited?: () => void | Promise<void>;
  caseName: string | null;
  /**
   * UC-CASE-005 — every linked case the viewer may open (server-filtered).
   * When present it is the authority for the case list and per-case unlink;
   * absent (older API) the single `caseName` alias renders as before.
   */
  cases?: LinkedCase[];
  onRemoveLinkedCase?: (caseId: string) => void;
  relatedEvidenceCount: number | null;
  multipart: boolean;
  itemCount: number;
  note: string | null;
  items: RelationshipItem[];
  actionBusy: boolean;
  /**
   * Phase EVIDENCE-RELATIONSHIPS-GATE — when false (Personal /
   * non-investigation workspaces), the Manage button + per-row
   * Remove buttons are hidden. Items still render as read-only
   * when present. Defaults to `true` for back-compat with any
   * caller that hasn't yet passed it.
   */
  canManageRelationships?: boolean;
  onAssignCase: () => void;
  onRemoveCase: (() => void) | null;
  onOpenRelationshipEditor: () => void;
  onOpenLinkedEvidence: (id: string) => void;
  onRemoveRelationship?: (relationshipId: string) => void | Promise<void>;
}) {
  const expansionCopy = useExpansionCopy();
  const { confirm } = useConfirmAction();
  const [editing, setEditing] = useState<{ id: string; type: string; note: string } | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const canEdit = Boolean(evidenceId && onRelationshipEdited && canManageRelationships);

  const saveEdit = async () => {
    if (!editing || !evidenceId || editBusy) return;
    setEditBusy(true);
    setEditError(null);
    try {
      await apiFetch(
        `/v1/evidence/${encodeURIComponent(evidenceId)}/relationships/${encodeURIComponent(editing.id)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ relationshipType: editing.type, note: editing.note.trim() || null }),
        },
      );
      setEditing(null);
      await onRelationshipEdited?.();
    } catch (err) {
      setEditError(relationshipEditRefusal(err));
    } finally {
      setEditBusy(false);
    }
  };

  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      id="relationships"
      className="evidence-detail-review-section"
      data-evidence-section="case-relationships"
    >
      {/* Case actions stay permission-gated exactly as before: Remove case is
          rendered only when the parent supplies a handler (i.e. a case is
          attached), Manage relationships only where the workspace can manage
          them, and both disable while a mutation is in flight. */}
      <div className="evidence-detail-review-head">
        <h2 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-head__title">{expansionCopy.text("Case & relationships")}</h2>
        <div className="evidence-detail-review-head__actions">
          {/* PRO-E2-09 (WS-ENT) — a case link is a write: offered on the same
              answer as the other relationship writes. */}
          {expansionCopy.text(canManageRelationships ? (
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="app-ghost-action"
            onClick={onAssignCase}
            data-evidence-action="assign-case"
          >
            {expansionCopy.text((cases ? cases.length > 0 : Boolean(caseName)) ? "Reassign case" : "Assign case")}
          </button>
          ) : null)}
          {expansionCopy.text(onRemoveCase && !cases ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-ghost-action evidence-detail-destructive-action"
              onClick={onRemoveCase}
              disabled={actionBusy}
              data-evidence-action="remove-case"
            >{expansionCopy.text("Remove case")}</button>
          ) : null)}
          {expansionCopy.text(canManageRelationships ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              onClick={onOpenRelationshipEditor}
              disabled={actionBusy}
              data-evidence-action="manage-relationships"
            >{expansionCopy.text("Manage relationships")}</button>
          ) : null)}
        </div>
      </div>

      {/* Tracks come from the container, so a long case name wraps inside its
          own card and can never widen the grid or push a neighbour. */}
      <div className="evidence-detail-facts-grid" data-evidence-facts-grid>
        <div className="evidence-detail-fact">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__label">
            {expansionCopy.text(cases && cases.length > 1 ? `Linked cases (${cases.length})` : "Case assignment")}
          </span>
          {expansionCopy.text(cases ? (
            cases.length === 0 ? (
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__value">{expansionCopy.text("None (optional)")}</span>
            ) : (
              <ul className="evidence-detail-case-list" data-evidence-linked-cases>
                {expansionCopy.text(cases.map((c) => (
                  <li key={c.caseId} data-evidence-linked-case={c.caseId}>
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__value evidence-detail-fact__value--clamp">
                      {expansionCopy.text(c.caseName || "Untitled case")}
                    </span>
                    {expansionCopy.text(onRemoveLinkedCase ? (
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        className="app-ghost-action evidence-detail-destructive-action"
                        onClick={() => onRemoveLinkedCase(c.caseId)}
                        disabled={actionBusy}
                        data-evidence-action="remove-case"
                        aria-label={expansionCopy.text(`Remove from case ${c.caseName || "Untitled case"}`)}
                      >{expansionCopy.text("Remove")}</button>
                    ) : null)}
                  </li>
                )))}
              </ul>
            )
          ) : (
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__value evidence-detail-fact__value--clamp">
              {expansionCopy.text(caseName || "None (optional)")}
            </span>
          ))}
        </div>
        <div className="evidence-detail-fact">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__label">{expansionCopy.text("Related evidence")}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__value">
            {/* The server counts the records in the linked case; with no case
                there is nothing to count — said, not "Not available". */}
            {expansionCopy.text(relatedEvidenceCount != null
              ? `${relatedEvidenceCount} item${relatedEvidenceCount === 1 ? "" : "s"} in this case`
              : "No case linked")}
          </span>
        </div>
        <div className="evidence-detail-fact">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__label">{expansionCopy.text("Structure")}</span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__value">
            {expansionCopy.text(multipart ? "Multipart package" : "Single record")}
          </span>
        </div>
        <div className="evidence-detail-fact">
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-fact__label">{expansionCopy.text("Item count")}</span>
          <span className="evidence-detail-fact__value">{String(itemCount)}</span>
        </div>
      </div>

      {/* The server note only ever restates "no relationships yet", which
          the empty state below already says once. */}
      {expansionCopy.text(note && items.length > 0 ? <p className="evidence-detail-review-note">{note}</p> : null)}

      <div className="evidence-detail-linked">
        <div className="evidence-detail-review-head evidence-detail-review-head--sub">
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-head__title">{expansionCopy.text("Linked evidence relationships")}</h3>
          {expansionCopy.text(items.length > 0 ? (
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-review-head__count">{items.length}{expansionCopy.text(" recorded")}</span>
          ) : null)}
        </div>
        {items.length === 0 ? (
          // Canonical dashed empty state. It reports the absence; it never
          // invents a relationship that the response does not carry.
          <div className="evidence-detail-empty" data-evidence-linked-empty>
            <Unlink size={26} strokeWidth={1.75} aria-hidden="true" />
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("No linked evidence relationships recorded.")}</p>
          </div>
        ) : (
          <div className="evidence-detail-linked-list">
            {items.map((item) => (
              <article key={item.id} className="evidence-detail-linked-card">
                <div className="evidence-detail-linked-card__head">
                  <h4 className="evidence-detail-linked-card__title">
                    {item.linkedEvidence.title}
                  </h4>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-chip">
                    {expansionCopy.text(item.relationshipType.replace(/_/g, " "))}
                  </span>
                </div>
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-detail-linked-card__meta">
                  {expansionCopy.text(item.direction === "outbound"
                    ? "Links from this record"
                    : "Links to this record")}{expansionCopy.text(" ")}{expansionCopy.text("•")}{expansionCopy.text(" ")}
                  {/* F-13 — THE record-status label, never the raw enum. */}
                  {expansionCopy.text(evidenceRecordStatusLabel(item.linkedEvidence.status))}
                </p>
                {item.note ? (
                  <p className="evidence-detail-linked-card__meta">{item.note}</p>
                ) : null}
                {editing?.id === item.id ? (
                  <div className="evidence-detail-linked-card__edit" data-evidence-relationship-edit-form={item.id}>
                    <div className="evidence-detail-field">
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Relationship type")}</span>
                      <AppListbox
                        value={editing.type}
                        ariaLabel={expansionCopy.text("Relationship type")}
                        onChange={(next) => setEditing({ ...editing, type: next })}
                        options={RELATIONSHIP_TYPES.map((value) => ({ value, label: filterOptionLabel(value.replace(/_/g, " "), expansionCopy.locale) }))}
                      />
                    </div>
                    <label className="evidence-detail-field">
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Note")}</span>
                      <textarea
                        className="evidence-detail-textarea"
                        aria-label={expansionCopy.text("Relationship note")}
                        maxLength={1000}
                        value={editing.note}
                        onChange={(e) => setEditing({ ...editing, note: e.target.value })}
                      />
                    </label>
                    {expansionCopy.text(editError ? (
                      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="alert" className="evidence-detail-muted" data-evidence-relationship-edit-error>
                        {expansionCopy.text(editError)}
                      </p>
                    ) : null)}
                    <div className="evidence-detail-linked-card__actions">
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        className="app-secondary-action app-secondary-action--filled"
                        onClick={() => void saveEdit()}
                        disabled={editBusy}
                      >
                        {expansionCopy.text(editBusy ? "Saving…" : "Save relationship")}
                      </button>
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        className="app-ghost-action"
                        onClick={() => {
                          setEditing(null);
                          setEditError(null);
                        }}
                        disabled={editBusy}
                      >{expansionCopy.text("Cancel")}</button>
                    </div>
                  </div>
                ) : null}
                <div className="evidence-detail-linked-card__actions">
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    className="app-secondary-action"
                    onClick={() => onOpenLinkedEvidence(item.linkedEvidence.id)}
                    aria-label={expansionCopy.text(`Open linked evidence: ${item.linkedEvidence.title}`)}
                  >{expansionCopy.text("Open linked evidence")}</button>
                  {canEdit && editing?.id !== item.id ? (
                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      type="button"
                      className="app-ghost-action"
                      disabled={actionBusy || editBusy}
                      data-evidence-relationship-edit={item.id}
                      onClick={() => {
                        setEditError(null);
                        setEditing({ id: item.id, type: item.relationshipType, note: item.note ?? "" });
                      }}
                    >{expansionCopy.text("Edit relationship")}</button>
                  ) : null}
                  {onRemoveRelationship && canManageRelationships ? (
                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      type="button"
                      className="app-ghost-action evidence-detail-destructive-action"
                      disabled={actionBusy}
                      data-evidence-relationship-remove={item.id}
                      onClick={() => {
                        // D-3 closure — destructive relationship removal
                        // routed through ConfirmActionModal. The DELETE
                        // endpoint is audited server-side
                        // (RELATIONSHIP_DELETED reviewer-audit event).
                        void (async () => {
                          const ok = await confirm({
                            title: confirmationText("Remove this relationship?", expansionCopy.locale),
                            description: `Remove the "${item.relationshipType.replace(/_/g, " ").toLowerCase()}" relationship with "${item.linkedEvidence.title}"? The linked evidence record itself is not affected.`,
                            confirmLabel: confirmationText("Remove relationship", expansionCopy.locale),
                            tone: "warning",
                            testId: "evidence-relationship-remove",
                          });
                          if (ok) await onRemoveRelationship(item.id);
                        })();
                      }}
                    >{expansionCopy.text("Remove relationship")}</button>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
