"use client";
import { useCasesCopy as useExpansionCopy } from "../../../lib/cases-copy/use-cases-copy";

/**
 * Phase 32.8D-frontend-closure — Evidence search/link modal.
 *
 * Replaces the legacy `window.prompt("Evidence UUID:")` flow. Lists
 * evidence in the case's workspace (team or personal) via
 * `GET /v1/cases/:id/linkable-evidence?search=…`, surfaces lifecycle
 * + verification + readiness flags + an "already linked" badge, and
 * submits a single canonical `POST /v1/cases/:id/evidence-links`
 * request.
 *
 * Hard rules:
 *   - No raw evidence content. No signed URLs. The picker reads
 *     only bounded summary fields.
 *   - "Already linked" badge prevents the user from creating a
 *     duplicate link — the backend would also 409 on conflict.
 *   - Backend remains authoritative; this modal is UI only.
 */

import { AppListbox } from "../../app-primitives/AppListbox";
import { toSafeUserError } from "../../../lib/feedback/toSafeUserError";
import React, { useCallback, useEffect, useState, useRef } from "react";

import { identifierLabel } from "@proovra/shared";
import { apiFetch } from "../../../lib/api";
import { Button } from "../../ui/Button";
import { Modal } from "./Modal";

const EVIDENCE_LINK_ROLES = [
  "PRIMARY",
  "SUPPORTING",
  "RELATED",
  "DUPLICATE",
  "DERIVED",
  "CONTEXT",
] as const;
export type EvidenceLinkRole = (typeof EVIDENCE_LINK_ROLES)[number];

/** Operator wording for each link role. */
const ROLE_LABEL: Record<EvidenceLinkRole, string> = {
  PRIMARY: "Primary evidence",
  SUPPORTING: "Supporting evidence",
  RELATED: "Related material",
  DUPLICATE: "Duplicate of other evidence",
  DERIVED: "Derived from other evidence",
  CONTEXT: "Context only",
};

function roleLabel(role: string): string {
  return ROLE_LABEL[role as EvidenceLinkRole] ?? identifierLabel(role);
}

type LinkableEvidenceItem = {
  id: string;
  title: string;
  type: string;
  status: string;
  verificationStatus: string | null;
  lifecycleState: string | null;
  createdAt: string;
  reportReady: boolean;
  packageReady: boolean;
  alreadyLinked: boolean;
  existingLinkRole: string | null;
};

type LinkableEnvelope = {
  items: LinkableEvidenceItem[];
  nextCursor: string | null;
};

type LoadState =
  | { status: "loading" }
  | {
      status: "ready";
      items: LinkableEvidenceItem[];
      nextCursor: string | null;
      loadingMore: boolean;
    }
  | { status: "error"; message: string };

function dedupeById<T>(
  prev: ReadonlyArray<T>,
  next: ReadonlyArray<T>,
  id: (t: T) => string,
): T[] {
  const seen = new Set<string>(prev.map(id));
  const out = [...prev];
  for (const item of next) {
    const key = id(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function EvidenceLinkModal({
  open,
  caseId,
  onClose,
  onSubmit,
}: {
  open: boolean;
  caseId: string;
  onClose: () => void;
  onSubmit: (input: {
    evidenceId: string;
    role: EvidenceLinkRole;
    reason: string | null;
  }) => Promise<{ ok: boolean }>;
}) {
  const expansionCopy = useExpansionCopy();
  const [search, setSearch] = useState("");
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [selectedEvidenceId, setSelectedEvidenceId] = useState<string | null>(
    null,
  );
  const [role, setRole] = useState<EvidenceLinkRole>("SUPPORTING");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // PRO-K1C-02 — only the newest search's answer is applied: a slower answer
  // to an earlier query never replaces it.
  const reloadSeqRef = useRef(0);
  const reload = useCallback(
    async (q: string) => {
      const mine = ++reloadSeqRef.current;
      setState({ status: "loading" });
      try {
        const qs = new URLSearchParams();
        if (q.trim()) qs.set("search", q.trim());
        qs.set("limit", "25");
        const envelope = (await apiFetch(
          `/v1/cases/${encodeURIComponent(caseId)}/linkable-evidence?${qs.toString()}`,
          { method: "GET" },
        )) as LinkableEnvelope;
        if (mine !== reloadSeqRef.current) return;
        setState({
          status: "ready",
          items: envelope.items,
          nextCursor: envelope.nextCursor ?? null,
          loadingMore: false,
        });
      } catch (err) {
        if (mine !== reloadSeqRef.current) return;
        const e = err as { message?: string };
        setState({
          status: "error",
          message: toSafeUserError(e, { message: "Unable to load evidence." }).message,
        });
      }
    },
    [caseId],
  );

  const loadMore = useCallback(async () => {
    if (state.status !== "ready" || !state.nextCursor || state.loadingMore)
      return;
    setState({ ...state, loadingMore: true });
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("search", search.trim());
      qs.set("limit", "25");
      qs.set("cursor", state.nextCursor);
      const envelope = (await apiFetch(
        `/v1/cases/${encodeURIComponent(caseId)}/linkable-evidence?${qs.toString()}`,
        { method: "GET" },
      )) as LinkableEnvelope;
      setState((prev) =>
        prev.status === "ready"
          ? {
              ...prev,
              items: dedupeById(prev.items, envelope.items, (x) => x.id),
              nextCursor: envelope.nextCursor ?? null,
              loadingMore: false,
            }
          : prev,
      );
    } catch (err) {
      const e = err as { message?: string };
      setState({
        status: "error",
        message: toSafeUserError(e, { message: "Unable to load more evidence." }).message,
      });
    }
  }, [state, search, caseId]);

  // Search resets cursor; debounced.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      void reload(search);
    }, search ? 200 : 0);
    return () => clearTimeout(t);
  }, [open, search, reload]);

  useEffect(() => {
    if (!open) {
      setSearch("");
      setSelectedEvidenceId(null);
      setRole("SUPPORTING");
      setReason("");
      setSubmitting(false);
    }
  }, [open]);

  const items = state.status === "ready" ? state.items : [];
  const selected =
    items.find((e) => e.id === selectedEvidenceId) ?? null;
  const cannotLink = selected?.alreadyLinked ?? false;
  const submitDisabledReason = !selectedEvidenceId
    ? "Select the evidence to link."
    : cannotLink
      ? "This evidence is already linked to the matter."
      : undefined;

  const handleSubmit = useCallback(async () => {
    if (!selectedEvidenceId) return;
    setSubmitting(true);
    const result = await onSubmit({
      evidenceId: selectedEvidenceId,
      role,
      reason: reason.trim() ? reason.trim() : null,
    });
    setSubmitting(false);
    if (result.ok) onClose();
  }, [selectedEvidenceId, role, reason, onSubmit, onClose]);

  return (
    <Modal
      open={open}
      title={expansionCopy.text("Link evidence to this matter")}
      onClose={onClose}
      testid="evidence-link-modal"
      dismissDisabled={submitting}
      footer={
        <>
          <button
            type="button"
            className="cases-filter-chip"
            data-matter-evidence-link-cancel
            onClick={onClose}
            disabled={submitting}
          >{expansionCopy.text("Cancel")}</button>
          <Button
            variant="primary"
            size="sm"
            data-matter-evidence-link-submit
            onClick={() => void handleSubmit()}
            loading={submitting}
            disabled={Boolean(submitDisabledReason)}
            disabledReason={submitDisabledReason}
          >
            {expansionCopy.text(submitting ? "Linking…" : "Link evidence")}
          </Button>
        </>
      }
    >
      <input
        type="search"
        placeholder={expansionCopy.text("Search evidence by title")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        data-matter-evidence-link-search-input
        className="cases-filter-search"
        style={{ width: "100%", marginBottom: 10 }}
      />
      <div
        data-matter-evidence-link-list
        style={{
          maxHeight: 280,
          overflowY: "auto",
          border: "1px solid rgba(255,255,255,0.06)",
          borderRadius: 10,
          marginBottom: 12,
        }}
      >
        {expansionCopy.text(state.status === "loading" ? (
          <div className="cc-section-note">{expansionCopy.text("Loading evidence…")}</div>
        ) : state.status === "error" ? (
          <div
            className="cc-section-note"
            data-matter-evidence-link-error
          >
            {state.message}
          </div>
        ) : items.length === 0 ? (
          <div className="cc-section-note">{expansionCopy.text("No evidence matches the search.")}</div>
        ) : (
          <ul
            role="listbox"
            aria-label={expansionCopy.text("Workspace evidence")}
            style={{ listStyle: "none", padding: 0, margin: 0 }}
          >
            {expansionCopy.text(items.map((ev) => {
              const isSelected = ev.id === selectedEvidenceId;
              return (
                <li
                  key={ev.id}
                  data-matter-evidence-link-row={ev.id}
                  data-matter-evidence-link-row-selected={
                    isSelected ? "true" : "false"
                  }
                >
                  <button
                    type="button"
                    onClick={() => setSelectedEvidenceId(ev.id)}
                    aria-selected={isSelected}
                    role="option"
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      width: "100%",
                      padding: "10px 12px",
                      background: isSelected
                        ? "rgba(183,157,132,0.18)"
                        : "transparent",
                      border: "none",
                      color: "inherit",
                      textAlign: "left",
                      cursor: "pointer",
                      gap: 6,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 8,
                        alignItems: "center",
                      }}
                    >
                      <span
                        data-matter-evidence-link-row-title
                        style={{ fontWeight: 600 }}
                      >
                        {ev.title}
                      </span>
                      {expansionCopy.text(ev.alreadyLinked ? (
                        <span
                          className="app-status-badge" data-tone="slate"
                          data-matter-evidence-link-row-already-linked
                          data-existing-role={ev.existingLinkRole ?? ""}
                        >{expansionCopy.text("Already linked")}{expansionCopy.text(ev.existingLinkRole
                            ? ` (${roleLabel(ev.existingLinkRole).toLowerCase()})`
                            : "")}
                        </span>
                      ) : null)}
                    </div>
                    <div
                      style={{
                        display: "flex",
                        gap: 8,
                        flexWrap: "wrap",
                        fontSize: 12,
                        opacity: 0.85,
                      }}
                    >
                      <span
                        className="app-status-badge" data-tone="slate"
                        data-matter-evidence-link-row-type={ev.type}
                      >
                        {expansionCopy.text(identifierLabel(ev.type))}
                      </span>
                      <span data-matter-evidence-link-row-status={ev.status}>
                        {expansionCopy.text(identifierLabel(ev.status))}
                      </span>
                      {expansionCopy.text(ev.lifecycleState ? (
                        <span
                          data-matter-evidence-link-row-lifecycle={
                            ev.lifecycleState
                          }
                        >
                          {expansionCopy.text(identifierLabel(ev.lifecycleState))}
                        </span>
                      ) : null)}
                      {expansionCopy.text(ev.verificationStatus ? (
                        <span
                          data-matter-evidence-link-row-verification={
                            ev.verificationStatus
                          }
                        >
                          {expansionCopy.text(identifierLabel(ev.verificationStatus))}
                        </span>
                      ) : null)}
                      <span
                        data-matter-evidence-link-row-report-ready={
                          ev.reportReady ? "true" : "false"
                        }
                      >
                        {expansionCopy.text(ev.reportReady ? "Report ready" : "No report")}
                      </span>
                      <span
                        data-matter-evidence-link-row-package-ready={
                          ev.packageReady ? "true" : "false"
                        }
                      >
                        {expansionCopy.text(ev.packageReady ? "Package ready" : "No package")}
                      </span>
                    </div>
                  </button>
                </li>
              );
            }))}
          </ul>
        ))}
      </div>

      {expansionCopy.text(state.status === "ready" && state.nextCursor ? (
        <div
          data-matter-evidence-link-load-more-row
          style={{ display: "flex", justifyContent: "center", marginBottom: 12 }}
        >
          <button
            type="button"
            className="cases-filter-chip"
            data-matter-evidence-link-load-more
            disabled={state.loadingMore}
            onClick={() => void loadMore()}
          >
            {expansionCopy.text(state.loadingMore ? "Loading…" : "Load more evidence")}
          </button>
        </div>
      ) : null)}

      <div
        style={{ display: "grid", gap: 10 }}
        data-matter-evidence-link-form
      >
        <label style={{ display: "grid", gap: 4 }}>
          <span style={{ fontSize: 12, opacity: 0.85 }}>{expansionCopy.text("Link role")}</span>
          <AppListbox
            value={role}
            options={[
              ...EVIDENCE_LINK_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] })),
            ]}
            onChange={(next) => setRole(next as EvidenceLinkRole)}
            disabled={submitting}
            triggerProps={{ "data-matter-evidence-link-role": "" }}
          />
        </label>
        <label style={{ display: "grid", gap: 4 }}>
          <span style={{ fontSize: 12, opacity: 0.85 }}>{expansionCopy.text("Reason / note (optional, ≤ 400 characters)")}</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={400}
            rows={3}
            disabled={submitting}
            data-matter-evidence-link-reason
            placeholder={expansionCopy.text("Why is this evidence linked to the matter?")}
            style={{
              background: "rgba(255,255,255,0.03)",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: 10,
              padding: 8,
              color: "inherit",
              resize: "vertical",
            }}
          />
        </label>
      </div>
    </Modal>
  );
}
