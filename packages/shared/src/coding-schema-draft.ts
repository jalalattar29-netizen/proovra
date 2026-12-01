/**
 * Coding templates (2026-12-01) — the ONE definition check for a coding
 * schema draft, used by the API (save, publish, install) and by the web editor
 * (Validate, inline field errors). A template is a bounded, structured set of
 * fields from CODING_FIELD_TYPES; it is not a general-purpose form builder.
 *
 * Every issue names the path of the input it is about (`label`,
 * `fields.2.slug`, `fields.1.options.0.value`, `fields.3.max`, …) so a form
 * can tie the message to its control, and a stable `code` for tests.
 *
 * Coding records an assessment. Nothing here approves, rejects or establishes
 * authenticity.
 */

import {
  CODING_FIELD_TYPES,
  CODING_SCHEMA_CATEGORIES,
  CODING_SCHEMA_DEFAULT_SLUGS,
  type CodingFieldType,
} from "./reviewer-workspace.js";

export const CODING_SCHEMA_DRAFT_LIMITS = {
  /** Template and field identifiers (the slug the server already enforces). */
  identifierPattern: /^[a-z0-9][a-z0-9_-]{0,78}[a-z0-9]$/,
  /** Choice values. The defaults use lowercase words joined by `_`. */
  optionValuePattern: /^[a-z0-9][a-z0-9_-]{0,62}$/,
  labelMax: 180,
  descriptionMax: 800,
  helpTextMax: 800,
  fieldsMin: 1,
  fieldsMax: 40,
  optionsMin: 1,
  optionsMax: 50,
  optionLabelMax: 120,
  /** TEXT maxLength bounds; the coding write door's default is 2000. */
  textMaxLengthMin: 1,
  textMaxLengthMax: 2000,
  /** NUMERIC min/max must be finite and within this magnitude. */
  numericAbsMax: 1_000_000_000_000,
} as const;

/** Field types whose options are a list of choices. */
export const CODING_CHOICE_FIELD_TYPES: ReadonlyArray<CodingFieldType> = ["SINGLE_SELECT", "MULTI_SELECT"];

export type CodingSchemaDraftIssueCode =
  | "REQUIRED"
  | "TOO_LONG"
  | "INVALID_IDENTIFIER"
  | "RESERVED_IDENTIFIER"
  | "DUPLICATE_IDENTIFIER"
  | "INVALID_TYPE"
  | "INVALID_CATEGORY"
  | "TOO_FEW_FIELDS"
  | "TOO_MANY_FIELDS"
  | "OPTIONS_REQUIRED"
  | "TOO_MANY_OPTIONS"
  | "INVALID_OPTION_VALUE"
  | "DUPLICATE_OPTION"
  | "OPTION_LABEL_REQUIRED"
  | "OPTIONS_NOT_ALLOWED"
  | "INVALID_BOUND"
  | "BOUNDS_REVERSED"
  | "INVALID_MAX_LENGTH";

export type CodingSchemaDraftIssue = {
  path: string;
  code: CodingSchemaDraftIssueCode;
  message: string;
};

export type CodingFieldDraftInput = {
  slug: string;
  label: string;
  fieldType: string;
  required: boolean;
  helpText?: string | null;
  options?: Record<string, unknown> | null;
};

export type CodingSchemaDraftInput = {
  /** Checked only when `checkSlug` is set (a new template); an edit keeps its identifier. */
  slug?: string;
  label: string;
  category: string;
  description?: string | null;
  fields: ReadonlyArray<CodingFieldDraftInput>;
};

const L = CODING_SCHEMA_DRAFT_LIMITS;

const IDENTIFIER_HELP =
  "Use 2–80 lowercase letters, digits, - or _, starting and ending with a letter or digit.";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function blank(v: unknown): boolean {
  return typeof v !== "string" || v.trim().length === 0;
}

function finiteBound(v: unknown): boolean {
  return typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= L.numericAbsMax;
}

/**
 * Every problem with a draft definition, in input order. An empty list means
 * the definition can be published. `checkSlug` also checks the template
 * identifier (new templates); `allowReservedSlug` admits the default catalog's
 * own identifiers (the installer).
 */
export function validateCodingSchemaDraft(
  draft: CodingSchemaDraftInput,
  opts: { checkSlug?: boolean; allowReservedSlug?: boolean } = {},
): CodingSchemaDraftIssue[] {
  const issues: CodingSchemaDraftIssue[] = [];
  const add = (path: string, code: CodingSchemaDraftIssueCode, message: string) =>
    issues.push({ path, code, message });

  if (opts.checkSlug) {
    const slug = draft.slug ?? "";
    if (blank(slug)) add("slug", "REQUIRED", "Enter an identifier for the template.");
    else if (!L.identifierPattern.test(slug)) add("slug", "INVALID_IDENTIFIER", IDENTIFIER_HELP);
    else if (!opts.allowReservedSlug && (CODING_SCHEMA_DEFAULT_SLUGS as ReadonlyArray<string>).includes(slug)) {
      add("slug", "RESERVED_IDENTIFIER", "This identifier belongs to a default template. Choose another.");
    }
  }

  if (blank(draft.label)) add("label", "REQUIRED", "Enter a name for the template.");
  else if (draft.label.length > L.labelMax) add("label", "TOO_LONG", `Use at most ${L.labelMax} characters.`);

  if (!(CODING_SCHEMA_CATEGORIES as ReadonlyArray<string>).includes(draft.category)) {
    add("category", "INVALID_CATEGORY", "Choose a category.");
  }

  if (draft.description != null) {
    if (typeof draft.description !== "string") add("description", "TOO_LONG", "Enter the description as text.");
    else if (draft.description.length > L.descriptionMax) {
      add("description", "TOO_LONG", `Use at most ${L.descriptionMax} characters.`);
    }
  }

  const fields = Array.isArray(draft.fields) ? draft.fields : [];
  if (fields.length < L.fieldsMin) add("fields", "TOO_FEW_FIELDS", "Add at least one field.");
  if (fields.length > L.fieldsMax) add("fields", "TOO_MANY_FIELDS", `A template has at most ${L.fieldsMax} fields.`);

  const seen = new Map<string, number>();
  fields.forEach((raw, i) => {
    const p = `fields.${i}`;
    const f = (isPlainObject(raw) ? raw : {}) as Partial<CodingFieldDraftInput>;
    const slug = typeof f.slug === "string" ? f.slug : "";
    if (blank(slug)) add(`${p}.slug`, "REQUIRED", "Enter an identifier for the field.");
    else if (!L.identifierPattern.test(slug)) add(`${p}.slug`, "INVALID_IDENTIFIER", IDENTIFIER_HELP);
    else if (seen.has(slug)) add(`${p}.slug`, "DUPLICATE_IDENTIFIER", "Another field already uses this identifier.");
    else seen.set(slug, i);

    if (blank(f.label)) add(`${p}.label`, "REQUIRED", "Enter a label for the field.");
    else if ((f.label as string).length > L.labelMax) add(`${p}.label`, "TOO_LONG", `Use at most ${L.labelMax} characters.`);

    if (f.helpText != null && (typeof f.helpText !== "string" || f.helpText.length > L.helpTextMax)) {
      add(`${p}.helpText`, "TOO_LONG", `Use at most ${L.helpTextMax} characters.`);
    }

    const type = typeof f.fieldType === "string" ? f.fieldType : "";
    if (!(CODING_FIELD_TYPES as ReadonlyArray<string>).includes(type)) {
      add(`${p}.fieldType`, "INVALID_TYPE", "Choose a field type.");
      return;
    }
    const options = f.options == null ? {} : f.options;
    if (!isPlainObject(options)) {
      add(`${p}.options`, "OPTIONS_NOT_ALLOWED", "The field settings are not valid for this type.");
      return;
    }
    const keys = Object.keys(options).filter((k) => options[k] !== undefined && options[k] !== null);

    if (type === "SINGLE_SELECT" || type === "MULTI_SELECT") {
      if (keys.some((k) => k !== "options")) {
        add(`${p}.options`, "OPTIONS_NOT_ALLOWED", "A choice field takes only a list of choices.");
      }
      const list = options["options"];
      if (!Array.isArray(list) || list.length < L.optionsMin) {
        add(`${p}.options`, "OPTIONS_REQUIRED", "Add at least one choice.");
        return;
      }
      if (list.length > L.optionsMax) add(`${p}.options`, "TOO_MANY_OPTIONS", `A field has at most ${L.optionsMax} choices.`);
      const values = new Set<string>();
      list.forEach((o, j) => {
        const op = `${p}.options.${j}`;
        const opt = isPlainObject(o) ? o : {};
        const value = typeof opt["value"] === "string" ? (opt["value"] as string) : "";
        if (blank(value)) add(`${op}.value`, "REQUIRED", "Enter a value for the choice.");
        else if (!L.optionValuePattern.test(value)) {
          add(`${op}.value`, "INVALID_OPTION_VALUE", "Use 1–63 lowercase letters, digits, - or _, starting with a letter or digit.");
        } else if (values.has(value)) add(`${op}.value`, "DUPLICATE_OPTION", "Another choice already uses this value.");
        else values.add(value);
        if (blank(opt["label"])) add(`${op}.label`, "OPTION_LABEL_REQUIRED", "Enter a label for the choice.");
        else if ((opt["label"] as string).length > L.optionLabelMax) {
          add(`${op}.label`, "TOO_LONG", `Use at most ${L.optionLabelMax} characters.`);
        }
      });
      return;
    }
    if (type === "TEXT") {
      if (keys.some((k) => k !== "maxLength")) {
        add(`${p}.options`, "OPTIONS_NOT_ALLOWED", "A text field takes only a maximum length.");
      }
      const max = options["maxLength"];
      if (
        max != null &&
        (typeof max !== "number" || !Number.isInteger(max) || max < L.textMaxLengthMin || max > L.textMaxLengthMax)
      ) {
        add(`${p}.maxLength`, "INVALID_MAX_LENGTH", `Enter a whole number from ${L.textMaxLengthMin} to ${L.textMaxLengthMax}.`);
      }
      return;
    }
    if (type === "NUMERIC") {
      if (keys.some((k) => k !== "min" && k !== "max")) {
        add(`${p}.options`, "OPTIONS_NOT_ALLOWED", "A number field takes only a minimum and a maximum.");
      }
      const min = options["min"];
      const max = options["max"];
      const minOk = min == null || finiteBound(min);
      const maxOk = max == null || finiteBound(max);
      if (!minOk) add(`${p}.min`, "INVALID_BOUND", "Enter a number for the minimum.");
      if (!maxOk) add(`${p}.max`, "INVALID_BOUND", "Enter a number for the maximum.");
      if (minOk && maxOk && typeof min === "number" && typeof max === "number" && min > max) {
        add(`${p}.max`, "BOUNDS_REVERSED", "The maximum must be at least the minimum.");
      }
      return;
    }
    // BOOLEAN, CONFIDENCE_SCORE, REVIEWER_VERDICT, RISK_LEVEL, ESCALATION_LEVEL:
    // their values are fixed by the type.
    if (keys.length > 0) {
      add(`${p}.options`, "OPTIONS_NOT_ALLOWED", "This field type has no settings.");
    }
  });
  return issues;
}

/**
 * The options blob stored for a field: only the keys its type uses, with
 * absent bounds dropped. Call on a definition that validated.
 */
export function normalizeCodingFieldOptions(field: CodingFieldDraftInput): Record<string, unknown> | null {
  const o = isPlainObject(field.options) ? field.options : {};
  switch (field.fieldType) {
    case "SINGLE_SELECT":
    case "MULTI_SELECT":
      return {
        options: (Array.isArray(o["options"]) ? o["options"] : []).map((x) => {
          const opt = isPlainObject(x) ? x : {};
          return { value: String(opt["value"] ?? ""), label: String(opt["label"] ?? "").trim() };
        }),
      };
    case "TEXT":
      return typeof o["maxLength"] === "number" ? { maxLength: o["maxLength"] } : null;
    case "NUMERIC": {
      const out: Record<string, unknown> = {};
      if (typeof o["min"] === "number") out["min"] = o["min"];
      if (typeof o["max"] === "number") out["max"] = o["max"];
      return Object.keys(out).length > 0 ? out : null;
    }
    default:
      return null;
  }
}

/** A template or field identifier proposed from a label ("Damage summary" → "damage-summary"). */
export function codingIdentifierFromLabel(label: string): string {
  const s = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return s;
}
