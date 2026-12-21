"use client";
import { useIntakeVerifyCopy as useExpansionCopy } from "../../../../../lib/intake-verify-copy/use-intake-verify-copy";

/**
 * Intake links wizard — shared field primitives.
 *
 * `ChoiceCard` is the ONE radio anatomy on this surface (link type, delivery
 * channel, sender identity, location policy). The whole card is a `<label>`
 * wrapping its own `<input type="radio">`, so:
 *   - the hit target is the card, not a 13px circle,
 *   - there is no nested interactive element,
 *   - the accessible name is the title + description the operator reads,
 *   - checked / focus / disabled are real form states, not JS-painted classes.
 *
 * `KindChip` is the same idea for the accepted-file-type checkboxes, built on
 * the canonical `.app-checkbox`.
 */

import * as React from "react";

export function Field({
  label,
  htmlFor,
  help,
  error,
  required,
  children,
}: {
  label: React.ReactNode;
  htmlFor?: string;
  help?: React.ReactNode;
  error?: string | null;
  required?: boolean;
  children: React.ReactNode;
}) {
  const expansionCopy = useExpansionCopy();
  const helpId = htmlFor ? `${htmlFor}-help` : undefined;
  const errorId = htmlFor ? `${htmlFor}-error` : undefined;
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="ilk-field">
      <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-field-label" htmlFor={htmlFor}>
        {expansionCopy.text(label)}
        {expansionCopy.text(required ? (
          <>
            {expansionCopy.text(" ")}
            <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-required">{expansionCopy.text("(required)")}</span>
          </>
        ) : null)}
      </label>
      {children}
      {expansionCopy.text(help ? (
        <p className="app-field-help" id={helpId}>
          {help}
        </p>
      ) : null)}
      {expansionCopy.text(error ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-error" id={errorId} role="alert">
          {expansionCopy.text(error)}
        </p>
      ) : null)}
    </div>
  );
}

export type ChoiceOption<T extends string> = {
  value: T;
  title: string;
  description: string;
  icon?: React.ReactNode;
  /** Restrained supporting note — deliberately not a status badge. */
  note?: string;
  disabled?: boolean;
  disabledReason?: string;
};

export function ChoiceCards<T extends string>({
  name,
  legend,
  options,
  value,
  onChange,
  columns = 1,
  error,
  help,
  testAttr,
}: {
  name: string;
  legend: React.ReactNode;
  options: ReadonlyArray<ChoiceOption<T>>;
  value: T;
  onChange: (next: T) => void;
  columns?: 1 | 2;
  error?: string | null;
  help?: React.ReactNode;
  /** `data-<testAttr>` is stamped on every card with its wire value. */
  testAttr: string;
}) {
  const expansionCopy = useExpansionCopy();
  const groupId = React.useId();
  return (
    <fieldset data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="ilk-fieldset" data-intake-link-choice-group={name}>
      <legend className="ilk-fieldset__legend">{expansionCopy.text(legend)}</legend>
      <div className="ilk-choices" data-columns={String(columns)}>
        {expansionCopy.text(options.map((opt) => {
          const selected = value === opt.value;
          const descId = `${groupId}-${opt.value}-desc`;
          return (
            <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              key={opt.value}
              className="ilk-choice"
              data-selected={selected ? "true" : "false"}
              {...{ [`data-${testAttr}`]: opt.value }}
            >
              <input
                className="ilk-choice__input"
                type="radio"
                name={`${name}-${groupId}`}
                value={opt.value}
                checked={selected}
                disabled={opt.disabled}
                aria-describedby={descId}
                onChange={() => onChange(opt.value)}
                {...{ [`data-${testAttr}-input`]: opt.value }}
              />
              {expansionCopy.text(opt.icon ? (
                <span className="ilk-choice__icon">{opt.icon}</span>
              ) : null)}
              <span className="ilk-choice__body">
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-choice__title">
                  {expansionCopy.text(opt.title)}
                  {expansionCopy.text(opt.note ? (
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-choice__note">{expansionCopy.text(opt.note)}</span>
                  ) : null)}
                </span>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-choice__desc" id={descId}>
                  {expansionCopy.text(opt.disabled && opt.disabledReason
                    ? opt.disabledReason
                    : opt.description)}
                </span>
              </span>
            </label>
          );
        }))}
      </div>
      {expansionCopy.text(help ? <p className="app-field-help">{help}</p> : null)}
      {expansionCopy.text(error ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-error" role="alert">
          {expansionCopy.text(error)}
        </p>
      ) : null)}
    </fieldset>
  );
}

export function KindChips<T extends string>({
  legend,
  options,
  selected,
  onToggle,
  error,
  help,
}: {
  legend: React.ReactNode;
  options: ReadonlyArray<{
    value: T;
    label: string;
    hint: string;
    icon: React.ReactNode;
  }>;
  selected: ReadonlyArray<T>;
  onToggle: (value: T, next: boolean) => void;
  error?: string | null;
  help?: React.ReactNode;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <fieldset data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="ilk-fieldset" data-intake-link-accepted-kinds>
      <legend className="ilk-fieldset__legend">{expansionCopy.text(legend)}</legend>
      <div className="ilk-kinds">
        {expansionCopy.text(options.map((opt) => {
          const checked = selected.includes(opt.value);
          return (
            <label
              key={opt.value}
              className="ilk-kind"
              data-intake-link-accepted-kind={opt.value}
              data-selected={checked ? "true" : "false"}
            >
              <input
                type="checkbox"
                className="app-checkbox"
                checked={checked}
                onChange={(e) => onToggle(opt.value, e.target.checked)}
                data-intake-link-accepted-kind-input={opt.value}
              />
              <span className="ilk-kind__icon">{opt.icon}</span>
              <span className="ilk-kind__body">
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-kind__label">{expansionCopy.text(opt.label)}</span>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-kind__hint">{expansionCopy.text(opt.hint)}</span>
              </span>
            </label>
          );
        }))}
      </div>
      {expansionCopy.text(help ? <p className="app-field-help">{help}</p> : null)}
      {expansionCopy.text(error ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-error" role="alert">
          {expansionCopy.text(error)}
        </p>
      ) : null)}
    </fieldset>
  );
}
