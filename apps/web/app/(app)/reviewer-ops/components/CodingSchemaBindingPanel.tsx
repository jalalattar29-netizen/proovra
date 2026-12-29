"use client";
import { filterOptionLabel } from "../../../../lib/filter-option-copy";
import {useClosureCopy} from "../../../../lib/closure-copy/use-closure-copy";

/**
 * Batch J — bind a published coding schema to a review.
 *
 *   GET  /v1/reviewer/work/:workflowId/coding?teamId=       schemaBinding (reread)
 *   GET  /v1/coding/schemas?teamId=&status=PUBLISHED        the choices
 *   POST /v1/reviewer/work/:workflowId/bind-schema?teamId=  { schemaId }  (review.assign)
 *     409 SCHEMA_NOT_FOUND | WORKFLOW_NOT_FOUND, 403 NOT_PERMITTED
 *
 * Coding fields only appear in the Reviewer Workspace once a review is bound
 * to a schema, and nothing in the product bound one, so the coding feature
 * was unreachable. Whether the caller may bind comes from the server's
 * reviewer projection (capabilities), never from a role string. Success is
 * announced only after the binding is reread from the server.
 *
 * Schema authoring and publishing are deliberately out of scope here.
 *
 * TEAM-UI-SPEC §1/§2 — an `app-panel` card with canonical controls only: the
 * toggle and Cancel are secondary / ghost, "Bind schema" is the filled
 * secondary (no extra primary on the inspector). A disabled control keeps its
 * reason as visible help text linked by `aria-describedby`.
 */

import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import type { ReviewerCapability } from "@proovra/shared";

import { AppStatusText } from "../../../../components/app-primitives/AppStatusText";
import { apiFetch } from "../../../../lib/api";
import { PLAN_REFUSAL_COPY, isPlanRefusal } from "../../../../lib/feedback/plan-refusal";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { fetchReviewerWorkspace } from "../../../../lib/reviewer-workspace/reviewer-api";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";

export type SchemaBinding = {
  id: string;
  label: string;
  version: number;
  status: string;
} | null;

type Load<T> =
  | { kind: "loading" }
  | { kind: "ready"; value: T }
  /** Coding templates (2026-12-01) — `plan`: the workspace's plan does not include review coding. */
  | { kind: "denied"; plan?: boolean }
  | { kind: "failed"; message: string };

/** Coding templates (2026-12-01) — who sets coding schemas up (`review.schema.author` = workspace OWNER). */
export const SCHEMA_SETUP_BY_OWNER = "A workspace owner can set one up.";

type PublishedSchema = { id: string; label: string; version: number };

function statusOf(err: unknown): number {
  const s = (err as { statusCode?: unknown } | null)?.statusCode;
  return typeof s === "number" ? s : 0;
}
function codeOf(err: unknown): string {
  const c = (err as { code?: unknown } | null)?.code;
  return typeof c === "string" ? c : "";
}

export function CodingSchemaBindingPanel({
  teamId,
  workflowId,
  onBound,
  refreshKey = 0,
}: {
  teamId: string;
  workflowId: string;
  /**
   * Closure 2026-11-29 (UX-04) — bumped by the page after every action, so a
   * review archived or reopened here re-reads its binding and closed state
   * (the card used to keep offering "Choose coding schema" after an archive).
   */
  refreshKey?: number;
  /**
   * Review remediation §6 (F-19) — called once a bind is confirmed by the
   * server reread, so the parent re-reads the coding values and fields
   * immediately (no page reload).
   */
  onBound?: () => void;
}) {
  // Keyed so a workspace or review switch drops every pending response.
  return (
    <BindingWorkspace key={`${teamId}:${workflowId}`} teamId={teamId} workflowId={workflowId} onBound={onBound} refreshKey={refreshKey} />
  );
}

function BindingWorkspace({
  teamId,
  workflowId,
  onBound,
  refreshKey,
}: {
  teamId: string;
  workflowId: string;
  onBound?: () => void;
  refreshKey: number;
}) {
  const closureCopy = useClosureCopy();
  const { confirm } = useConfirmAction();
  const formId = useId();
  const q = `teamId=${encodeURIComponent(teamId)}`;
  const codingUrl = `/v1/reviewer/work/${encodeURIComponent(workflowId)}/coding?${q}`;
  const [binding, setBinding] = useState<Load<SchemaBinding>>({ kind: "loading" });
  // Closure 2026-11-29 (UX-04 / RP-10) — a finished review keeps its schema.
  const [closed, setClosed] = useState(false);
  const [caps, setCaps] = useState<ReadonlyArray<ReviewerCapability> | "loading" | "failed">("loading");
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<Load<PublishedSchema[]>>({ kind: "loading" });
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const alive = useRef(true);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const selectRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const readBinding = useCallback(async (): Promise<SchemaBinding | undefined> => {
    try {
      const res = await apiFetch(codingUrl, { method: "GET" });
      const value = (res?.schemaBinding ?? null) as SchemaBinding;
      if (alive.current) {
        setBinding({ kind: "ready", value });
        setClosed((res?.writable?.reason ?? null) === "workflow_closed");
      }
      return value;
    } catch (err) {
      if (alive.current) {
        const status = statusOf(err);
        setBinding(
          isPlanRefusal(err)
            ? { kind: "denied", plan: true }
            : status === 403 || status === 404
            ? { kind: "denied" }
            : {
                kind: "failed",
                message: toSafeUserError(err, {
                  message: "The template for this review could not be loaded.",
                }).message,
              },
        );
      }
      return undefined;
    }
  }, [codingUrl]);

  useEffect(() => {
    void readBinding();
  }, [readBinding, refreshKey]);

  useEffect(() => {
    fetchReviewerWorkspace(teamId)
      .then((ws) => {
        if (alive.current) setCaps(ws ? ws.capabilities : "failed");
      })
      .catch(() => {
        if (alive.current) setCaps("failed");
      });
  }, [readBinding, teamId]);

  // Closure 2026-11-29 (UX-04) — the published choices are read up front, so
  // the card can say "nothing is published yet" (with a setup path for whoever
  // may install schemas) instead of opening a form whose Bind can never work.
  useEffect(() => {
    let current = true;
    setChoices({ kind: "loading" });
    apiFetch(`/v1/coding/schemas?${q}&status=PUBLISHED`, { method: "GET" })
      .then((res: { schemas?: PublishedSchema[] } | null) => {
        if (!current || !alive.current) return;
        setChoices({ kind: "ready", value: Array.isArray(res?.schemas) ? res.schemas : [] });
      })
      .catch((err: unknown) => {
        if (!current || !alive.current) return;
        setChoices(
          statusOf(err) === 403
            ? { kind: "denied" }
            : {
                kind: "failed",
                message: toSafeUserError(err, {
                  message: "Published templates could not be loaded. Try again.",
                }).message,
              },
        );
      });
    return () => {
      current = false;
    };
  }, [q]);

  useEffect(() => {
    if (open && choices.kind === "ready") selectRef.current?.focus();
  }, [open, choices.kind]);

  const canBind = Array.isArray(caps) && caps.includes("review.assign");
  const canAuthorSchemas = Array.isArray(caps) && caps.includes("review.schema.author");
  const nonePublished = choices.kind === "ready" && choices.value.length === 0;
  const setupHref = `/review/settings?section=schemas&returnTo=${encodeURIComponent(`/reviewer-ops/${workflowId}`)}`;
  const permissionReason =
    caps === "loading"
      ? "Checking your reviewer permissions…"
      : caps === "failed"
        ? "Your reviewer permissions could not be loaded. Refresh the page to try again."
        : !canBind
          ? "Only reviewers who can assign reviews can change the template."
          : undefined;
  const current = binding.kind === "ready" ? binding.value : null;
  const toggleReason =
    permissionReason ??
    (binding.kind !== "ready" ? "Load the current template first." : undefined);
  const submitReason = busy
    ? undefined
    : choices.kind !== "ready"
      ? "Load the published templates first."
      : !selected
        ? "Choose a published template."
        : current?.id === selected
          ? "This review already uses that template."
          : permissionReason;

  function close() {
    setOpen(false);
    setSelected("");
    toggleRef.current?.focus();
  }

  async function bind() {
    if (busy || submitReason || choices.kind !== "ready") return;
    const schema = choices.value.find((s) => s.id === selected);
    if (!schema) return;
    setBusy(true);
    setNotice("");
    setFailure("");
    try {
      const ok = await confirm({
        title: current ? closureCopy.text("Change this review's template?") : closureCopy.text("Use this template for this review?"),
        description: current
          ? closureCopy.text(`The assessment will use "${schema.label}" instead of "${current.label}". The fields change; values already entered are kept.`)
          : closureCopy.text(`This review's assessment will use the fields of "${schema.label}".`),
        confirmLabel: current ? closureCopy.text("Change template") : closureCopy.text("Use template"),
        tone: current ? "warning" : "neutral",
      });
      if (!ok || !alive.current) return;
      try {
        await apiFetch(
          `/v1/reviewer/work/${encodeURIComponent(workflowId)}/bind-schema?${q}`,
          { method: "POST", body: JSON.stringify({ schemaId: schema.id }) },
        );
      } catch (err) {
        if (!alive.current) return;
        const code = codeOf(err);
        const status = statusOf(err);
        setFailure(
          code === "SCHEMA_NOT_FOUND"
            ? "That template is no longer published in this workspace. Choose another."
            : code === "WORKFLOW_NOT_FOUND"
              ? "This review no longer exists in this workspace."
              : code === "WORKFLOW_CLOSED"
                ? "This review is finished, so its template can no longer be changed. Reopen it first."
              : status === 403
                ? "Only reviewers who can assign reviews can change the template."
                : toSafeUserError(err, {
                    message: "The template could not be applied. Nothing was changed.",
                  }).message,
        );
        return;
      }
      const reread = await readBinding();
      if (!alive.current) return;
      if (reread?.id === schema.id) {
        setNotice(`Template set to "${reread.label}". Its assessment fields are shown below.`);
        setOpen(false);
        setSelected("");
        toggleRef.current?.focus();
        onBound?.();
      } else {
        setFailure(
          reread === undefined
            ? "The template was sent, but this review could not be reloaded to confirm it. Refresh before continuing."
            : "The template was sent, but this review does not show it yet. Refresh before continuing.",
        );
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  return (
      <section data-closure-ui={closureCopy.locale}
        className="app-panel"
        aria-labelledby={`${formId}-title`}
        data-coding-schema-binding
        style={{ minWidth: 0, overflowWrap: "anywhere", marginBottom: 12 }}
      >
        <div className="app-panel__head">
          <h3 id={`${formId}-title`} className="app-panel__title">{closureCopy.text("Template")}</h3>
        </div>
        <div className="app-panel__body" style={{ display: "grid", gap: 8, minWidth: 0 }}>
        {binding.kind === "loading" ? <p role="status">{closureCopy.text("Loading the template…")}</p> : null}
        {binding.kind === "denied" ? (
          <p role="alert" data-coding-schema-denied={binding.plan ? "plan" : "permission"}>
            {binding.plan
              ? PLAN_REFUSAL_COPY
              : closureCopy.text("This review's template is not available to you in this workspace.")}
          </p>
        ) : null}
        {binding.kind === "failed" ? <p role="alert">{binding.message}</p> : null}
        {binding.kind === "ready" ? (
          <p data-coding-schema-current>
            {current
              ? closureCopy.text(`${current.label} (version ${current.version})`)
              : closureCopy.text("No template is in use, so this review has no assessment fields.")}
            {current && current.status === "ARCHIVED" ? (
              <>
                {" "}
                <AppStatusText tone="slate" data-coding-schema-archived-version>{closureCopy.text("Archived version")}</AppStatusText>
              </>
            ) : null}
          </p>
        ) : null}
        {binding.kind === "ready" && current && current.status === "ARCHIVED" && !closed ? (
          <p className="app-field-help" data-coding-schema-archived-note style={{ margin: 0 }}>{closureCopy.text("This version was archived after this review started using it. The review keeps it and its values; it can no longer be chosen for other reviews.")}</p>
        ) : null}
        {binding.kind === "ready" && closed ? (
          <p className="app-field-help" data-coding-schema-closed style={{ margin: 0 }}>{closureCopy.text("This review is finished, so its template is part of its record and cannot be changed. Reopen the review to use another template.")}</p>
        ) : null}
        {binding.kind === "ready" && !closed && !current && nonePublished ? (
          <div className="app-field-help" data-coding-schema-none-published style={{ margin: 0, display: "grid", gap: 6 }}>
            <span>{closureCopy.text("An assessment is optional: this review can be decided without one.")}{" "}
              {canAuthorSchemas
                ? closureCopy.text("No review template is published in this workspace.")
                : closureCopy.locale === "de" ? "In diesem Arbeitsbereich ist keine Prüfvorlage veröffentlicht. Der Inhaber des Arbeitsbereichs kann eine einrichten."
                : closureCopy.text(`No review template is published in this workspace. ${SCHEMA_SETUP_BY_OWNER}`)}
            </span>
            {canAuthorSchemas ? (
              <span>
                <Link href={setupHref} className="app-secondary-action" data-coding-schema-setup>{closureCopy.text("Set up review templates")}</Link>
              </span>
            ) : null}
          </div>
        ) : null}
        {binding.kind === "ready" && !closed && !(nonePublished && !current) ? (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, minWidth: 0 }}>
          <button
            type="button"
            ref={toggleRef}
            className="app-secondary-action"
            aria-expanded={open}
            aria-controls={`${formId}-form`}
            disabled={Boolean(toggleReason) || busy}
            aria-describedby={toggleReason ? `${formId}-toggle-reason` : undefined}
            title={toggleReason ?? undefined}
            data-disabled-reason={toggleReason ?? undefined}
            onClick={() => (open ? close() : setOpen(true))}
            data-coding-schema-binding-toggle
          >
            {current ? closureCopy.text("Change template") : closureCopy.text("Use a template")}
          </button>
          {toggleReason ? (
            <span id={`${formId}-toggle-reason`} className="app-field-help" style={{ margin: 0 }}>
              {toggleReason}
            </span>
          ) : null}
        </div>
        ) : null}
        {open && !closed ? (
          <form
            id={`${formId}-form`}
            aria-busy={busy}
            aria-label={closureCopy.text("Choose a template")}
            onKeyDown={(e) => {
              // 2026-12-02 — Escape anywhere in the open picker closes it; nothing is sent.
              if (e.key === "Escape" && !busy && !e.defaultPrevented) {
                e.preventDefault();
                close();
              }
            }}
            onSubmit={(e) => {
              e.preventDefault();
              void bind();
            }}
            style={{ display: "grid", gap: 8, marginTop: 8, minWidth: 0 }}
          >
            {choices.kind === "loading" ? <p role="status">{closureCopy.text("Loading published templates…")}</p> : null}
            {choices.kind === "denied" ? (
              <p role="alert">{closureCopy.text("You do not have access to this workspace's review templates.")}</p>
            ) : null}
            {choices.kind === "failed" ? <p role="alert">{choices.message}</p> : null}
            {choices.kind === "ready" && choices.value.length === 0 ? (
              <p>{closureCopy.text("No template is installed in this workspace yet.")}{" "}
                {canAuthorSchemas ? <Link href={setupHref}>{closureCopy.text("Set up review templates")}</Link> : closureCopy.locale === "de" ? "Der Inhaber des Arbeitsbereichs kann eine einrichten." : SCHEMA_SETUP_BY_OWNER}
              </p>
            ) : null}
            {choices.kind === "ready" && choices.value.length > 0 ? (
              <>
                <label className="app-field-label" htmlFor={`${formId}-schema`}>{closureCopy.text("Published template")}</label>
                <AppListbox
                  value={selected}
                  options={[
                    { value: "", label: filterOptionLabel("Choose a template…", closureCopy.locale) },
                    ...choices.value.map((s) => ({ value: s.id, label: `${s.label} (version ${s.version})` })),
                  ]}
                  onChange={(next) => setSelected(next)}
                  id={`${formId}-schema`}
                  disabled={busy}
                  triggerRef={selectRef}
                  style={{ maxWidth: "100%" }}
                />
              </>
            ) : null}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button
                type="submit"
                className="app-secondary-action app-secondary-action--filled"
                disabled={Boolean(submitReason) || busy}
                aria-busy={busy || undefined}
                aria-describedby={submitReason && !busy ? `${formId}-submit-reason` : undefined}
                title={submitReason && !busy ? submitReason : undefined}
                data-disabled-reason={submitReason && !busy ? submitReason : undefined}
                data-coding-schema-binding-submit
              >
                {busy ? (
                  <>
                    <span className="app-spinner" aria-hidden="true" />{closureCopy.text(" Applying…")}</>
                ) : (
                  closureCopy.text("Use template")
                )}
              </button>
              <button type="button" className="app-secondary-action" onClick={close} disabled={busy} data-coding-schema-binding-cancel>{closureCopy.text("Cancel")}</button>
              {submitReason && !busy ? (
                <span id={`${formId}-submit-reason`} className="app-field-help" style={{ margin: 0, flexBasis: "100%" }}>
                  {submitReason}
                </span>
              ) : null}
            </div>
          </form>
        ) : null}
        {notice ? <p role="status" className="app-field-help" style={{ margin: 0 }}>{notice}</p> : null}
        {failure ? <p role="alert" className="app-field-error" style={{ margin: 0 }}>{failure}</p> : null}
        </div>
      </section>
  );
}
