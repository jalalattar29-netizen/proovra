"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";

import { useEffect, useState } from "react";
import { apiFetch } from "../../../../lib/api";
import { formatUserDateTime } from "../../../../lib/date";
import type { EvidenceAnnotationsResponse, EvidenceAnnotation } from "../lib/evidence-library-types";
import { PANEL_LOAD_FAILED, panelWriteError } from "./panelFeedback";

export function AnnotationPanel({
  evidenceId,
  defaultPartId,
}: {
  evidenceId: string;
  defaultPartId?: string | null;
}) {
  const expansionCopy = useExpansionCopy();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<EvidenceAnnotation[]>([]);
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(false);
  const [canWrite, setCanWrite] = useState(false);
  // PRO-E1C-01 — a failed read is not "no annotations"; a refused write is said.
  const [loadFailed, setLoadFailed] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // PRO-CENZ-01 — the author edits their own annotation (DEC-15 / PRO-E2-03:
  // PATCH /v1/evidence/:id/annotations/:annotationId is author-only, and the
  // list projects viewerCanEdit). The control was missing; the route was not.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState("");

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      try {
        const data = (await apiFetch(`/v1/evidence/${evidenceId}/annotations`)) as EvidenceAnnotationsResponse;
        if (!cancelled) {
          setItems(Array.isArray(data.items) ? data.items : []);
          setCanWrite(data.canWrite === true);
          setLoadFailed(false);
        }
      } catch {
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [evidenceId, open, reloadKey]);

  const createAnnotation = async () => {
    setWriteError(null);
    try {
      const data = (await apiFetch(`/v1/evidence/${evidenceId}/annotations`, {
        method: "POST",
        body: JSON.stringify({
          evidencePartId: defaultPartId ?? null,
          annotationType: "TEXT",
          body,
          coordinateSpace: "NORMALIZED",
        }),
      })) as EvidenceAnnotationsResponse;
      if (data.annotation) {
        setItems((current) => [data.annotation!, ...current]);
        setBody("");
      }
    } catch (err) {
      setWriteError(panelWriteError(err, "The annotation was not saved."));
    }
  };

  const deleteAnnotation = async (annotationId: string) => {
    setWriteError(null);
    try {
      await apiFetch(`/v1/evidence/${evidenceId}/annotations/${annotationId}`, { method: "DELETE" });
      setItems((current) => current.filter((item) => item.id !== annotationId));
    } catch (err) {
      setWriteError(panelWriteError(err, "The annotation was not deleted."));
    }
  };

  const saveEdit = async () => {
    if (!editingId) return;
    setWriteError(null);
    try {
      const data = (await apiFetch(`/v1/evidence/${evidenceId}/annotations/${editingId}`, {
        method: "PATCH",
        body: JSON.stringify({ body: editingBody }),
      })) as EvidenceAnnotationsResponse;
      if (data.annotation) {
        setItems((current) => current.map((item) => (item.id === editingId ? data.annotation! : item)));
        setEditingId(null);
        setEditingBody("");
      }
    } catch (err) {
      setWriteError(panelWriteError(err, "The edit was not saved."));
    }
  };

  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evidence-library-panel">
      <details open={open} onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)}>
        <summary className="evidence-library-expand-summary">{expansionCopy.text("Annotations")}</summary>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.text("Annotations are reviewer notes layered over the review surface. They do not modify preserved evidence.")}</p>
        {expansionCopy.text(canWrite ? (
          <>
            <textarea
              className="evidence-library-textarea"
              value={body}
              onChange={(event) => setBody(event.target.value)}

            />
            <div className="evidence-library-panel__actions evd-block--tight">
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action app-secondary-action--filled" onClick={() => void createAnnotation()} disabled={!body.trim()}>{expansionCopy.text("Add Text Annotation")}</button>
            </div>
          </>
        ) : null)}
        {expansionCopy.text(writeError ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="alert" className="evidence-library-muted" data-panel-write-error>
            {expansionCopy.text(writeError)}
          </p>
        ) : null)}
        {expansionCopy.text(loading ? <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.text("Loading annotations...")}</p> : null)}
        {expansionCopy.text(!loading && loadFailed ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="alert" className="evidence-library-muted" data-panel-load-failed>
            {expansionCopy.text(PANEL_LOAD_FAILED)}{expansionCopy.text(" ")}
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => setReloadKey((n) => n + 1)}>{expansionCopy.text("Try again")}</button>
          </p>
        ) : null)}
        {expansionCopy.text(!loading && !loadFailed && items.length === 0 ? <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.text("No annotations yet.")}</p> : null)}
        <div className="evidence-library-note-grid">
          {items.map((item) => (
            <div key={item.id} className="evidence-library-note-card">
              <strong>{item.annotationType}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">
                {item.author.displayName || item.author.email || expansionCopy.text("Reviewer")}{expansionCopy.text(" •")}{expansionCopy.text(" ")}
                {formatUserDateTime(item.createdAt)} {expansionCopy.text(item.edited ? "• Edited" : "")}
              </p>
              {editingId === item.id ? (
                <>
                  <textarea
                    className="evidence-library-textarea"
                    aria-label={expansionCopy.text("Edit annotation")}
                    value={editingBody}
                    onChange={(event) => setEditingBody(event.target.value)}
                  />
                  <div className="evidence-library-panel__actions evd-block--tight">
                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action app-secondary-action--filled" onClick={() => void saveEdit()} disabled={!editingBody.trim()}>{expansionCopy.text("Save")}</button>
                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => setEditingId(null)}>{expansionCopy.text("Cancel")}</button>
                  </div>
                </>
              ) : (
                <>
                  <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(item.body || "Annotation metadata recorded.")}</p>
                  {canWrite ? (
                    <div className="evidence-library-panel__actions evd-block--tight">
                      {/* Only the author is offered Edit (server-projected viewerCanEdit).
                          Fail closed: a row without the projection is not offered Edit. */}
                      {item.viewerCanEdit === true ? (
                        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          type="button"
                          className="app-secondary-action"
                          onClick={() => {
                            setEditingId(item.id);
                            setEditingBody(item.body ?? "");
                          }}
                        >{expansionCopy.text("Edit")}</button>
                      ) : null}
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-ghost-action evidence-detail-destructive-action" onClick={() => void deleteAnnotation(item.id)}>{expansionCopy.text("Delete")}</button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}
