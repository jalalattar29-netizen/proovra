"use client";
import { confirmationText } from "../../../../lib/confirmation-copy";
import { filterOptionLabel } from "../../../../lib/filter-option-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../../lib/evidence-copy/use-evidence-copy";

/**
 * Coding templates (2026-12-01) — the draft editor of Review settings →
 * Coding schemas. A template is a bounded set of structured fields from the
 * shared CODING_FIELD_TYPES (not a general-purpose form builder):
 *
 *   name, category, description, and per field: type, label, identifier,
 *   required, help text, and the settings its type takes (choices, number
 *   bounds, text length).
 *
 * Validate runs the SAME shared check the API runs on save and publish
 * (`validateCodingSchemaDraft`), and every problem is shown under the control
 * it is about (`aria-invalid` + `aria-describedby`). Save draft keeps an
 * incomplete draft; Publish needs the complete definition. The editor sends
 * the revision it loaded (`expectedUpdatedAt`): a draft changed elsewhere is
 * a conflict that is said, never overwritten.
 *
 * Coded values record a reviewer's assessment; a template never approves,
 * rejects or establishes authenticity.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import {
  CODING_FIELD_TYPES,
  CODING_SCHEMA_CATEGORIES,
  CODING_SCHEMA_DRAFT_LIMITS,
  codingIdentifierFromLabel,
  identifierLabel,
  validateCodingSchemaDraft,
  type CodingFieldDraftInput,
  type CodingFieldType,
  type CodingSchemaDraftInput,
  type CodingSchemaDraftIssue,
} from "@proovra/shared";

import { Trash2 } from "lucide-react";
import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { CanonicalActionButton } from "../../../../components/external-review/CanonicalActionButton";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import { PLAN_REFUSAL_COPY, isPlanRefusal } from "../../../../lib/feedback/plan-refusal";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { fetchSchema } from "../../../../lib/reviewer-workspace/reviewer-api";
import {
  codingIssuesFromError,
  createCodingTemplate,
  publishCodingTemplate,
  saveCodingDraft,
} from "../../../../lib/reviewer-workspace/coding-schema-api";

/** What each field type is called in the editor. */
export const CODING_FIELD_TYPE_LABELS: Record<CodingFieldType, string> = {
  TEXT: "Text",
  NUMERIC: "Number",
  SINGLE_SELECT: "One choice",
  MULTI_SELECT: "Several choices",
  BOOLEAN: "Yes or no",
  CONFIDENCE_SCORE: "Confidence (0–100)",
  REVIEWER_VERDICT: "Recommendation",
  RISK_LEVEL: "Risk level",
  ESCALATION_LEVEL: "Escalation level (0–3)",
};

const INCOMPLETE_ON_SAVE = new Set(["TOO_FEW_FIELDS", "OPTIONS_REQUIRED"]);

type ChoiceRow = { value: string; label: string; valueTouched: boolean };
type FieldRow = {
  key: number;
  slug: string;
  slugTouched: boolean;
  label: string;
  fieldType: CodingFieldType;
  required: boolean;
  helpText: string;
  choices: ChoiceRow[];
  min: string;
  max: string;
  maxLength: string;
};

type Form = {
  slug: string;
  slugTouched: boolean;
  label: string;
  category: string;
  description: string;
  fields: FieldRow[];
};

export type EditorTarget = { kind: "new" } | { kind: "draft"; schemaId: string; notice?: string };

let nextKey = 1;
function blankField(): FieldRow {
  return {
    key: nextKey++,
    slug: "",
    slugTouched: false,
    label: "",
    fieldType: "TEXT",
    required: false,
    helpText: "",
    choices: [],
    min: "",
    max: "",
    maxLength: "",
  };
}

function numberOrRaw(s: string): number | string | undefined {
  const t = s.trim();
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : t;
}

function toFieldInput(f: FieldRow): CodingFieldDraftInput {
  let options: Record<string, unknown> | null = null;
  if (f.fieldType === "SINGLE_SELECT" || f.fieldType === "MULTI_SELECT") {
    options = { options: f.choices.map((c) => ({ value: c.value.trim(), label: c.label })) };
  } else if (f.fieldType === "NUMERIC") {
    const min = numberOrRaw(f.min);
    const max = numberOrRaw(f.max);
    options = { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
  } else if (f.fieldType === "TEXT") {
    const ml = numberOrRaw(f.maxLength);
    options = ml !== undefined ? { maxLength: ml } : null;
  }
  return {
    slug: f.slug.trim(),
    label: f.label,
    fieldType: f.fieldType,
    required: f.required,
    helpText: f.helpText.trim() ? f.helpText : null,
    options: options && Object.keys(options).length > 0 ? options : null,
  };
}

function toDefinition(form: Form): CodingSchemaDraftInput & { slug: string } {
  return {
    slug: form.slug.trim(),
    label: form.label,
    category: form.category,
    description: form.description.trim() ? form.description : null,
    fields: form.fields.map(toFieldInput),
  };
}

function fromSchema(schema: {
  slug: string;
  label: string;
  category: string;
  description: string | null;
  fields: ReadonlyArray<{
    slug: string;
    label: string;
    fieldType: CodingFieldType;
    required: boolean;
    helpText: string | null;
    options: Record<string, unknown> | null;
  }>;
}): Form {
  return {
    slug: schema.slug,
    slugTouched: true,
    label: schema.label ?? "",
    category: schema.category ?? "",
    description: schema.description ?? "",
    fields: schema.fields.map((f) => {
      const o = (f.options ?? {}) as Record<string, unknown>;
      const choices = Array.isArray(o["options"])
        ? (o["options"] as Array<{ value?: unknown; label?: unknown }>).map((c) => ({
            value: String(c.value ?? ""),
            label: String(c.label ?? ""),
            valueTouched: true,
          }))
        : [];
      return {
        ...blankField(),
        slug: f.slug,
        slugTouched: true,
        label: f.label,
        fieldType: f.fieldType,
        required: f.required,
        helpText: f.helpText ?? "",
        choices,
        min: typeof o["min"] === "number" ? String(o["min"]) : "",
        max: typeof o["max"] === "number" ? String(o["max"]) : "",
        maxLength: typeof o["maxLength"] === "number" ? String(o["maxLength"]) : "",
      };
    }),
  };
}

function statusOf(err: unknown): number {
  const s = (err as { statusCode?: unknown } | null)?.statusCode;
  return typeof s === "number" ? s : 0;
}
function codeOf(err: unknown): string {
  const c = (err as { code?: unknown } | null)?.code;
  return typeof c === "string" ? c : "";
}

/** What a refused template write means, in the editor's words. */
export function templateRefusalText(err: unknown): string {
  if (isPlanRefusal(err)) return PLAN_REFUSAL_COPY;
  switch (codeOf(err)) {
    case "CODING_SCHEMA_INVALID":
      return "The template has problems to fix. They are listed with each field.";
    case "CODING_SCHEMA_SLUG_TAKEN":
      return "A template with this identifier already exists in this workspace. Choose another identifier.";
    case "CODING_SCHEMA_DRAFT_CONFLICT":
      return "This draft was changed elsewhere since you opened it. Reload it to see the latest version; your edits here are not saved.";
    case "CODING_SCHEMA_NOT_DRAFT":
      return "This version was published or archived elsewhere, so it can no longer be changed. Close the editor; the list shows its state.";
    case "CODING_SCHEMA_DRAFT_EXISTS":
      return "This template already has a draft version. Edit that draft instead.";
    case "CODING_SCHEMA_ALREADY_ARCHIVED":
      return "This version is already archived.";
    default:
      break;
  }
  if (statusOf(err) === 403) return "Only a workspace owner can create or change review templates.";
  if (statusOf(err) === 404) return "This template no longer exists in this workspace.";
  return toSafeUserError(err, { message: "The template could not be saved. Nothing was changed; try again." }).message;
}

export function CodingTemplateEditor({
  teamId,
  target,
  onClose,
  onChanged,
}: {
  teamId: string;
  target: EditorTarget;
  onClose: () => void;
  /** After a save or publish: the list re-reads; `message` is announced by the page. */
  onChanged: (message: string | null) => void | Promise<void>;
}) {
  const expansionCopy = useExpansionCopy();
  const { confirm } = useConfirmAction();
  const uid = useId();
  const [schemaId, setSchemaId] = useState<string | null>(target.kind === "draft" ? target.schemaId : null);
  const [version, setVersion] = useState<number>(1);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(
    target.kind === "new"
      ? { slug: "", slugTouched: false, label: "", category: "", description: "", fields: [blankField()] }
      : null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [issues, setIssues] = useState<CodingSchemaDraftIssue[]>([]);
  const [showIssues, setShowIssues] = useState(false);
  const [busy, setBusy] = useState<"save" | "publish" | null>(null);
  const [notice, setNotice] = useState<string | null>(target.kind === "draft" ? (target.notice ?? null) : null);
  const [failure, setFailure] = useState<{ text: string; code: string } | null>(null);
  const alive = useRef(true);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // The draft being edited; read by the loader so its request names no argument.
  const draftIdRef = useRef<string | null>(schemaId);
  draftIdRef.current = schemaId;

  const loadDraft = useCallback(
    async () => {
      const id = draftIdRef.current;
      if (!id) return;
      setLoadError(null);
      try {
        const schema = await fetchSchema(id, teamId);
        if (!alive.current) return;
        if (!schema) {
          setLoadError("This template no longer exists in this workspace.");
          return;
        }
        if (schema.status !== "DRAFT") {
          setLoadError("This version is no longer a draft, so it cannot be changed here.");
          return;
        }
        setForm(fromSchema(schema));
        setVersion(schema.version);
        setUpdatedAt((schema as unknown as { updatedAt?: string }).updatedAt ?? null);
        setDirty(false);
        setIssues([]);
        setShowIssues(false);
        setFailure(null);
      } catch (err) {
        if (alive.current) setLoadError(templateRefusalText(err));
      }
    },
    [teamId],
  );

  useEffect(() => {
    if (target.kind === "draft") void loadDraft();
  }, [loadDraft, target]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const liveIssues = useMemo(
    () => (form ? validateCodingSchemaDraft(toDefinition(form), { checkSlug: schemaId === null }) : []),
    [form, schemaId],
  );
  const shown = showIssues ? issues : [];
  const issueAt = (path: string) => shown.find((i) => i.path === path)?.message;

  function update(next: (f: Form) => Form) {
    setForm((prev) => (prev ? next(prev) : prev));
    setDirty(true);
    if (showIssues) setShowIssues(false);
    setNotice(null);
  }
  function updateField(i: number, patch: Partial<FieldRow>) {
    update((f) => ({
      ...f,
      fields: f.fields.map((row, j) => {
        if (j !== i) return row;
        const merged = { ...row, ...patch };
        if (patch.label !== undefined && !row.slugTouched) merged.slug = codingIdentifierFromLabel(patch.label);
        return merged;
      }),
    }));
  }
  function updateChoice(i: number, c: number, patch: Partial<ChoiceRow>) {
    update((f) => ({
      ...f,
      fields: f.fields.map((row, j) =>
        j !== i
          ? row
          : {
              ...row,
              choices: row.choices.map((choice, k) => {
                if (k !== c) return choice;
                const merged = { ...choice, ...patch };
                if (patch.label !== undefined && !choice.valueTouched) {
                  merged.value = codingIdentifierFromLabel(patch.label).replace(/-/g, "_").slice(0, 63);
                }
                return merged;
              }),
            },
      ),
    }));
  }

  function validate(): CodingSchemaDraftIssue[] {
    setIssues(liveIssues);
    setShowIssues(true);
    return liveIssues;
  }

  async function save(): Promise<{ id: string; updatedAt: string } | null> {
    if (!form || busy) return null;
    const all = validate();
    const blocking = all.filter((i) => !INCOMPLETE_ON_SAVE.has(i.code));
    if (blocking.length > 0) {
      setFailure({ text: `The draft was not saved: ${blocking.length} problem${blocking.length === 1 ? "" : "s"} to fix.`, code: "LOCAL" });
      return null;
    }
    setBusy("save");
    setFailure(null);
    try {
      const def = toDefinition(form);
      const saved =
        schemaId === null
          ? await createCodingTemplate(teamId, def)
          : await saveCodingDraft(teamId, schemaId, { label: def.label, category: def.category, description: def.description, fields: def.fields }, updatedAt ?? "");
      if (!alive.current) return null;
      setSchemaId(saved.id);
      setVersion(saved.version);
      setUpdatedAt(saved.updatedAt);
      setDirty(false);
      setNotice(
        all.length > 0
          ? `Draft saved. It still needs ${all.length} change${all.length === 1 ? "" : "s"} before it can be published.`
          : "Draft saved. It can be published.",
      );
      await onChanged(null);
      return { id: saved.id, updatedAt: saved.updatedAt };
    } catch (err) {
      if (!alive.current) return null;
      const serverIssues = codingIssuesFromError(err);
      if (serverIssues.length > 0) {
        setIssues(serverIssues);
        setShowIssues(true);
      }
      if (codeOf(err) === "CODING_SCHEMA_SLUG_TAKEN") {
        setIssues([{ path: "slug", code: "DUPLICATE_IDENTIFIER", message: "A template with this identifier already exists. Choose another." }]);
        setShowIssues(true);
      }
      setFailure({ text: templateRefusalText(err), code: codeOf(err) });
      if (codeOf(err) === "CODING_SCHEMA_NOT_DRAFT") await onChanged(null);
      return null;
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  async function publish() {
    if (!form || busy || schemaId === null || dirty || !updatedAt) return;
    const all = validate();
    if (all.length > 0) {
      setFailure({ text: `This draft cannot be published yet: ${all.length} problem${all.length === 1 ? "" : "s"} to fix.`, code: "LOCAL" });
      return;
    }
    const ok = await confirm({
      title: `Publish "${form.label.trim()}" version ${version}?`,
      description:
        version > 1
          ? `It becomes the version offered on reviews, and the template's earlier published version is archived. Reviews already using an earlier version keep it. A published version cannot be changed; to change it later, create a new version.`
          : "It becomes available to choose on reviews. A published version cannot be changed; to change it later, create a new version.",
      confirmLabel: confirmationText("Publish", expansionCopy.locale),
    });
    if (!ok || !alive.current) return;
    setBusy("publish");
    setFailure(null);
    try {
      const res = await publishCodingTemplate(teamId, schemaId, updatedAt);
      if (!alive.current) return;
      await onChanged(
        `"${form.label.trim()}" version ${res.publishedVersion} is published and can be chosen on a review.${
          res.archivedPreviousSchemaId ? " The earlier version is archived; reviews already using it keep it." : ""
        }`,
      );
      onClose();
    } catch (err) {
      if (!alive.current) return;
      const serverIssues = codingIssuesFromError(err);
      if (serverIssues.length > 0) {
        setIssues(serverIssues);
        setShowIssues(true);
      }
      setFailure({ text: templateRefusalText(err), code: codeOf(err) });
      if (codeOf(err) === "CODING_SCHEMA_NOT_DRAFT") await onChanged(null);
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  const isNew = schemaId === null;
  const title = isNew ? "New template" : `Edit draft — version ${version}`;
  const publishReason =
    isNew || !updatedAt
      ? "Save the draft before publishing it."
      : dirty
        ? "Save your changes before publishing."
        : undefined;

  if (loadError) {
    return (
      <section className="app-panel" data-coding-template-editor aria-labelledby={`${uid}-title`}>
        <div className="app-panel__head">
          <h2 id={`${uid}-title`} className="app-panel__title" tabIndex={-1} ref={headingRef}>
            {title}
          </h2>
        </div>
        <div className="app-panel__body" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <p role="alert" className="app-field-error" style={{ margin: 0, flex: "1 1 220px" }} data-coding-template-load-error>
            {loadError}
          </p>
          <CanonicalActionButton variant="ghost" onClick={onClose}>{expansionCopy.text("Close")}</CanonicalActionButton>
        </div>
      </section>
    );
  }

  if (!form) {
    return (
      <section className="app-panel" data-coding-template-editor aria-labelledby={`${uid}-title`}>
        <div className="app-panel__head">
          <h2 id={`${uid}-title`} className="app-panel__title" tabIndex={-1} ref={headingRef}>
            {title}
          </h2>
        </div>
        <div className="app-panel__body">
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="status" className="app-field-help" style={{ margin: 0 }}>{expansionCopy.text("Loading the draft…")}</p>
        </div>
      </section>
    );
  }

  const textInput = (
    id: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    path: string,
    help: string,
    extra: { maxLength?: number; inputMode?: "numeric" | "decimal"; disabled?: boolean; placeholder?: string } = {},
  ) => {
    const err = issueAt(path);
    return (
      <div style={{ minWidth: 0 }}>
        <label className="app-field-label" htmlFor={id}>
          {expansionCopy.text(label)}
        </label>
        <input
          id={id}
          className="app-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={extra.maxLength}
          inputMode={extra.inputMode}
          disabled={extra.disabled || busy !== null}
          placeholder={extra.placeholder}
          aria-invalid={err ? true : undefined}
          aria-describedby={`${id}-help`}
          data-template-input={path}
        />
        {expansionCopy.text(err ? (
          <p className="app-field-error" id={`${id}-help`} data-template-error={path}>
            {expansionCopy.text(err)}
          </p>
        ) : (
          <p className="app-field-help" id={`${id}-help`}>
            {expansionCopy.text(help)}
          </p>
        ))}
      </div>
    );
  };

  const L = CODING_SCHEMA_DRAFT_LIMITS;
  return (
    <section data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="app-panel" data-coding-template-editor aria-labelledby={`${uid}-title`}>
      <div className="app-panel__head">
        <h2 id={`${uid}-title`} className="app-panel__title" tabIndex={-1} ref={headingRef}>
          {title}
        </h2>
      </div>
      <form
        className="app-panel__body review-panel-stack"
        aria-busy={busy !== null || undefined}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        style={{ display: "grid", gap: 12, minWidth: 0 }}
      >
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-help" style={{ margin: 0 }}>{expansionCopy.text("A template lists the fields a reviewer records for a review. Coded values record the reviewer's assessment; they do not approve, reject or establish authenticity.")}</p>
        {expansionCopy.text(showIssues && shown.length > 0 ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="alert" className="app-field-error" style={{ margin: 0 }} data-coding-template-issues>
            {expansionCopy.text(`${shown.length} problem${shown.length === 1 ? "" : "s"} to fix${
              shown.every((i) => INCOMPLETE_ON_SAVE.has(i.code)) ? " before publishing" : ""
            }. Each is shown with its field.`)}
          </p>
        ) : null)}
        {expansionCopy.text(showIssues && shown.length === 0 && failure === null ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="status" className="app-field-help" style={{ margin: 0 }} data-coding-template-valid>{expansionCopy.text("No problems found. The template can be published once it is saved.")}</p>
        ) : null)}
        {expansionCopy.text(issueAt("fields") ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-error" style={{ margin: 0 }} data-template-error="fields">
            {expansionCopy.text(issueAt("fields"))}
          </p>
        ) : null)}
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", minWidth: 0 }}>
          {expansionCopy.text(textInput(
            `${uid}-label`,
            "Template name",
            form.label,
            (v) => update((f) => ({ ...f, label: v, slug: f.slugTouched || !isNew ? f.slug : codingIdentifierFromLabel(v) })),
            "label",
            "Shown to reviewers when they choose a template.",
            { maxLength: L.labelMax },
          ))}
          {expansionCopy.text(textInput(
            `${uid}-slug`,
            "Identifier",
            form.slug,
            (v) => update((f) => ({ ...f, slug: v, slugTouched: true })),
            "slug",
            isNew ? "Lowercase letters, digits, - or _. It cannot be changed later." : "Fixed for every version of this template.",
            { maxLength: 80, disabled: !isNew },
          ))}
          <div style={{ minWidth: 0 }}>
            <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-label" htmlFor={`${uid}-category`}>{expansionCopy.text("Category")}</label>
            <AppListbox
              id={`${uid}-category`}
              value={form.category || null}
              placeholder={expansionCopy.text("Choose a category…")}
              options={CODING_SCHEMA_CATEGORIES.map((c) => ({ value: c, label: filterOptionLabel(identifierLabel(c), expansionCopy.locale) }))}
              onChange={(v) => update((f) => ({ ...f, category: v }))}
              disabled={busy !== null}
              triggerProps={{
                "aria-describedby": `${uid}-category-help`,
                "aria-invalid": issueAt("category") ? true : undefined,
              }}
              style={{ maxWidth: "100%" }}
            />
            {expansionCopy.text(issueAt("category") ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-error" id={`${uid}-category-help`} data-template-error="category">
                {expansionCopy.text(issueAt("category"))}
              </p>
            ) : (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-help" id={`${uid}-category-help`}>{expansionCopy.text("Groups templates in the list.")}</p>
            ))}
          </div>
        </div>
        {expansionCopy.text(textInput(
          `${uid}-description`,
          "Description (optional)",
          form.description,
          (v) => update((f) => ({ ...f, description: v })),
          "description",
          "What reviewers use this template for.",
          { maxLength: L.descriptionMax },
        ))}

        <div style={{ display: "grid", gap: 10, minWidth: 0 }} data-template-fields>
          {form.fields.map((row, i) => {
            const id = `${uid}-f${row.key}`;
            const p = `fields.${i}`;
            const typeErr = issueAt(`${p}.fieldType`);
            const optionsErr = issueAt(`${p}.options`);
            const isChoice = row.fieldType === "SINGLE_SELECT" || row.fieldType === "MULTI_SELECT";
            return (
              <fieldset key={row.key} className="review-criterion-row" data-template-field={i} style={{ minWidth: 0 }}>
                <legend className="app-field-label">{expansionCopy.text(`Field ${i + 1}${row.label.trim() ? `: ${row.label.trim()}` : ""}`)}</legend>
                <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", minWidth: 0 }}>
                  {textInput(`${id}-label`, "Label", row.label, (v) => updateField(i, { label: v }), `${p}.label`, "What the reviewer sees.", {
                    maxLength: L.labelMax,
                  })}
                  {expansionCopy.text(textInput(
                    `${id}-slug`,
                    "Identifier",
                    row.slug,
                    (v) => updateField(i, { slug: v, slugTouched: true }),
                    `${p}.slug`,
                    "Unique in this template.",
                    { maxLength: 80 },
                  ))}
                  <div style={{ minWidth: 0 }}>
                    <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-label" htmlFor={`${id}-type`}>{expansionCopy.text("Type")}</label>
                    <AppListbox
                      id={`${id}-type`}
                      value={row.fieldType}
                      options={CODING_FIELD_TYPES.map((t) => ({ value: t, label: filterOptionLabel(CODING_FIELD_TYPE_LABELS[t], expansionCopy.locale) }))}
                      onChange={(v) =>
                        updateField(i, {
                          fieldType: v,
                          choices:
                            (v === "SINGLE_SELECT" || v === "MULTI_SELECT") && row.choices.length === 0
                              ? [{ value: "", label: "", valueTouched: false }]
                              : row.choices,
                        })
                      }
                      disabled={busy !== null}
                      triggerProps={{ "aria-describedby": `${id}-type-help`, "aria-invalid": typeErr ? true : undefined }}
                      style={{ maxWidth: "100%" }}
                    />
                    {expansionCopy.text(typeErr ? (
                      <p className="app-field-error" id={`${id}-type-help`} data-template-error={`${p}.fieldType`}>
                        {typeErr}
                      </p>
                    ) : (
                      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-help" id={`${id}-type-help`}>
                        {expansionCopy.text(isChoice ? "Add the choices below." : "What kind of value the reviewer records.")}
                      </p>
                    ))}
                  </div>
                </div>
                {expansionCopy.text(row.fieldType === "NUMERIC" ? (
                  <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", minWidth: 0 }}>
                    {expansionCopy.text(textInput(`${id}-min`, "Minimum (optional)", row.min, (v) => updateField(i, { min: v }), `${p}.min`, "The lowest number allowed.", {
                      inputMode: "decimal",
                    }))}
                    {expansionCopy.text(textInput(`${id}-max`, "Maximum (optional)", row.max, (v) => updateField(i, { max: v }), `${p}.max`, "The highest number allowed.", {
                      inputMode: "decimal",
                    }))}
                  </div>
                ) : null)}
                {expansionCopy.text(row.fieldType === "TEXT"
                  ? textInput(
                      `${id}-maxlength`,
                      "Maximum length (optional)",
                      row.maxLength,
                      (v) => updateField(i, { maxLength: v }),
                      `${p}.maxLength`,
                      `Characters, up to ${L.textMaxLengthMax}.`,
                      { inputMode: "numeric" },
                    )
                  : null)}
                {expansionCopy.text(isChoice ? (
                  <div style={{ display: "grid", gap: 8, minWidth: 0 }} data-template-choices={i}>
                    {expansionCopy.text(optionsErr ? (
                      <p className="app-field-error" style={{ margin: 0 }} data-template-error={`${p}.options`}>
                        {optionsErr}
                      </p>
                    ) : null)}
                    {expansionCopy.text(row.choices.map((c, k) => (
                      <div key={k} style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr)) auto", alignItems: "start", minWidth: 0 }}>
                        {expansionCopy.text(textInput(`${id}-c${k}-label`, `Choice ${k + 1}`, c.label, (v) => updateChoice(i, k, { label: v }), `${p}.options.${k}.label`, "What the reviewer picks.", {
                          maxLength: L.optionLabelMax,
                        }))}
                        {expansionCopy.text(textInput(
                          `${id}-c${k}-value`,
                          `Choice ${k + 1} value`,
                          c.value,
                          (v) => updateChoice(i, k, { value: v, valueTouched: true }),
                          `${p}.options.${k}.value`,
                          "Stored with the entered value.",
                          { maxLength: 63 },
                        ))}
                        {/* Layout fix 12 (2026-12-01): a real button (the
                            secondary danger-entry style), named for its choice. */}
                        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          type="button"
                          className="app-secondary-action app-secondary-action--danger"
                          style={{ alignSelf: "center", justifySelf: "start" }}
                          disabled={busy !== null}
                          aria-label={expansionCopy.text(`Remove choice ${k + 1}`)}
                          onClick={() => updateField(i, { choices: row.choices.filter((_, j) => j !== k) })}
                          data-template-choice-remove={`${i}.${k}`}
                        >
                          <Trash2 size={14} aria-hidden="true" />{expansionCopy.text("Remove")}</button>
                      </div>
                    )))}
                    <div>
                      <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        type="button"
                        className="app-secondary-action"
                        disabled={busy !== null || row.choices.length >= L.optionsMax}
                        onClick={() => updateField(i, { choices: [...row.choices, { value: "", label: "", valueTouched: false }] })}
                        data-template-choice-add={i}
                      >{expansionCopy.text("Add choice")}</button>
                    </div>
                  </div>
                ) : optionsErr ? (
                  <p className="app-field-error" style={{ margin: 0 }} data-template-error={`${p}.options`}>
                    {optionsErr}
                  </p>
                ) : null)}
                {expansionCopy.text(textInput(`${id}-help`, "Help text (optional)", row.helpText, (v) => updateField(i, { helpText: v }), `${p}.helpText`, "Shown under the field on a review.", {
                  maxLength: L.helpTextMax,
                }))}
                <div className="review-criterion-row__foot">
                  <label className="review-check-row">
                    <input
                      type="checkbox"
                      className="app-checkbox"
                      checked={row.required}
                      disabled={busy !== null}
                      onChange={(e) => updateField(i, { required: e.target.checked })}
                      data-template-required={i}
                    />
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Required")}</span>
                  </label>
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    className="app-secondary-action app-secondary-action--danger"
                    disabled={busy !== null}
                    aria-label={expansionCopy.text(`Remove field ${i + 1}`)}
                    onClick={() => update((f) => ({ ...f, fields: f.fields.filter((_, j) => j !== i) }))}
                    data-template-field-remove={i}
                  >
                    <Trash2 size={14} aria-hidden="true" />{expansionCopy.text("Remove field")}</button>
                </div>
              </fieldset>
            );
          })}
          <div>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="app-secondary-action"
              disabled={busy !== null || form.fields.length >= L.fieldsMax}
              onClick={() => update((f) => ({ ...f, fields: [...f.fields, blankField()] }))}
              data-template-field-add
            >{expansionCopy.text("Add field")}</button>
          </div>
        </div>

        {expansionCopy.text(notice ? (
          <p role="status" className="app-field-help" style={{ margin: 0 }} data-coding-template-notice>
            {notice}
          </p>
        ) : null)}
        {expansionCopy.text(failure ? (
          <div role="alert" className="app-field-error" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} data-coding-template-failure={failure.code}>
            <span>{failure.text}</span>
            {expansionCopy.text(failure.code === "CODING_SCHEMA_DRAFT_CONFLICT" && schemaId ? (
              <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={() => void loadDraft()} data-coding-template-reload>{expansionCopy.text("Reload draft")}</button>
            ) : null)}
          </div>
        ) : null)}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <CanonicalActionButton variant="secondary" onClick={() => validate()} disabled={busy !== null} data-coding-template-validate>{expansionCopy.text("Validate")}</CanonicalActionButton>
          <CanonicalActionButton
            type="submit"
            variant="filled"
            busy={busy === "save"}
            disabled={busy !== null || (!isNew && !dirty)}
            disabledReason={!isNew && !dirty && busy === null ? "No unsaved changes." : undefined}
            data-coding-template-save
          >
            {expansionCopy.text(busy === "save" ? "Saving…" : "Save draft")}
          </CanonicalActionButton>
          <CanonicalActionButton
            variant="primary"
            busy={busy === "publish"}
            disabled={busy !== null || Boolean(publishReason)}
            disabledReason={publishReason}
            onClick={() => void publish()}
            data-coding-template-publish
          >
            {expansionCopy.text(busy === "publish" ? "Publishing…" : "Publish")}
          </CanonicalActionButton>
          <CanonicalActionButton variant="ghost" onClick={onClose} disabled={busy !== null} data-coding-template-close>
            {expansionCopy.text(dirty ? "Discard changes" : "Close")}
          </CanonicalActionButton>
          {expansionCopy.text(publishReason && busy === null ? (
            <span className="app-field-help" style={{ margin: 0 }} data-coding-template-publish-reason>
              {publishReason}
            </span>
          ) : null)}
        </div>
      </form>
    </section>
  );
}
