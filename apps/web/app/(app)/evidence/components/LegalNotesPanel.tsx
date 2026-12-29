"use client";
import { filterOptionLabel } from "../../../../lib/filter-option-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";

import { AppListbox } from "../../../../components/app-primitives";
import { useEffect, useState } from "react";
import { apiFetch } from "../../../../lib/api";
import { formatUserDateTime } from "../../../../lib/date";
import type { LegalNote, LegalNotesResponse } from "../lib/evidence-library-types";
import { PANEL_LOAD_FAILED, panelWriteError } from "./panelFeedback";

const NOTE_TYPES = ["GENERAL", "PRIVILEGED", "DISCLOSURE", "REVIEW_BOUNDARY", "HANDOFF"] as const;

export function LegalNotesPanel({ evidenceId }: { evidenceId: string }) {
  const expansionCopy = useExpansionCopy();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<LegalNote[]>([]);
  const [loading, setLoading] = useState(false);
  const [canWrite, setCanWrite] = useState(false);
  const [draft, setDraft] = useState("");
  const [noteType, setNoteType] = useState<(typeof NOTE_TYPES)[number]>("GENERAL");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState("");
  const [editingType, setEditingType] = useState<(typeof NOTE_TYPES)[number]>("GENERAL");
  // PRO-E1C-01 — a failed read is not "no legal notes"; a refused write is said.
  const [loadFailed, setLoadFailed] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      try {
        const data = (await apiFetch(`/v1/evidence/${evidenceId}/legal-notes`)) as LegalNotesResponse;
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

  const createNote = async () => {
    setWriteError(null);
    try {
      const data = (await apiFetch(`/v1/evidence/${evidenceId}/legal-notes`, {
        method: "POST",
        body: JSON.stringify({ body: draft, noteType }),
      })) as LegalNotesResponse;
      if (data.legalNote) {
        setItems((current) => [data.legalNote!, ...current]);
        setDraft("");
      }
    } catch (err) {
      setWriteError(panelWriteError(err, "The legal note was not saved."));
    }
  };

  const deleteNote = async (noteId: string) => {
    setWriteError(null);
    try {
      await apiFetch(`/v1/evidence/${evidenceId}/legal-notes/${noteId}`, { method: "DELETE" });
      setItems((current) => current.filter((item) => item.id !== noteId));
    } catch (err) {
      setWriteError(panelWriteError(err, "The legal note was not deleted."));
    }
  };

  const saveEdit = async () => {
    if (!editingId) return;
    setWriteError(null);
    try {
      const data = (await apiFetch(`/v1/evidence/${evidenceId}/legal-notes/${editingId}`, {
        method: "PATCH",
        body: JSON.stringify({ body: editingBody, noteType: editingType }),
      })) as LegalNotesResponse;
      if (data.legalNote) {
        setItems((current) => current.map((item) => (item.id === editingId ? data.legalNote! : item)));
        setEditingId(null);
        setEditingBody("");
        setEditingType("GENERAL");
      }
    } catch (err) {
      setWriteError(panelWriteError(err, "The edit was not saved."));
    }
  };

  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="evidence-library-panel evidence-library-panel--caution">
      <details open={open} onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)}>
        <summary className="evidence-library-expand-summary">{expansionCopy.text("Legal notes")}</summary>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.text("Legal notes are internal workspace notes. They do not determine legal outcome or evidentiary weight.")}</p>
        {expansionCopy.text(canWrite ? (
          <>
        <div className="evidence-library-case-toolbar evd-block--tight">
          <AppListbox
            value={noteType}
            ariaLabel={expansionCopy.text("Legal note type")}
            onChange={(next) => setNoteType(next as typeof noteType)}
            options={NOTE_TYPES.map((item) => ({
              value: item,
              label: filterOptionLabel(item.replace(/_/g, " "), expansionCopy.locale),
            }))}
          />
        </div>
        <textarea
          className="evidence-library-textarea"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}

        />
        <div className="evidence-library-panel__actions evd-block--tight">
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action app-secondary-action--filled" onClick={() => void createNote()} disabled={!draft.trim()}>{expansionCopy.text("Save Legal Note")}</button>
        </div>
          </>
        ) : null)}
        {expansionCopy.text(writeError ? (
          <p role="alert" className="evidence-library-muted" data-panel-write-error>
            {writeError}
          </p>
        ) : null)}
        {loading ? <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.text("Loading legal notes...")}</p> : null}
        {expansionCopy.text(!loading && loadFailed ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="alert" className="evidence-library-muted" data-panel-load-failed>
            {PANEL_LOAD_FAILED}{expansionCopy.text(" ")}
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => setReloadKey((n) => n + 1)}>{expansionCopy.text("Try again")}</button>
          </p>
        ) : null)}
        {!loading && !loadFailed && items.length === 0 ? <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">{expansionCopy.text("No legal notes yet.")}</p> : null}
        <div className="evidence-library-note-grid">
          {items.map((item) => (
            <div key={item.id} className="evidence-library-note-card">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(item.noteType.replace(/_/g, " "))}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="evidence-library-muted">
                {item.author.displayName || item.author.email || expansionCopy.text("Legal reviewer")}{expansionCopy.text(" •")}{expansionCopy.text(" ")}
                {formatUserDateTime(item.createdAt)} {expansionCopy.text(item.edited ? "• Edited" : "")}
              </p>
              {editingId === item.id ? (
                <>
                  <AppListbox
                    value={editingType}
                    ariaLabel={expansionCopy.text("Legal note type")}
                    onChange={(next) => setEditingType(next as typeof editingType)}
                    options={NOTE_TYPES.map((typeOption) => ({
                      value: typeOption,
                      label: filterOptionLabel(typeOption.replace(/_/g, " "), expansionCopy.locale),
                    }))}
                  />
                  <textarea
                    className="evidence-library-textarea"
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
                  <p>{item.body}</p>
                  {/* PRO-E2-09 — per note: the author or a manager (server-projected). */}
                  {canWrite && item.canManage !== false ? (
                    <div className="evidence-library-panel__actions evd-block--tight">
                      {item.viewerCanEdit === true ? (
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditingBody(item.body);
                          setEditingType(item.noteType);
                        }}
                      >{expansionCopy.text("Edit")}</button>
                      ) : null}
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-ghost-action evidence-detail-destructive-action" onClick={() => void deleteNote(item.id)}>{expansionCopy.text("Delete")}</button>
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
