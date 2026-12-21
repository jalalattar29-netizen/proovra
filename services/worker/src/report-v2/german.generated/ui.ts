// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import { escapeHtml } from "./formatters.js";
import type { SignalCard } from "./signal-cards.js";
import { CalloutModel, KeyValueRow, Tone } from "../types.js";
function toneClass(tone?: Tone): string {
    return tone ? ` tone-${tone}` : " tone-neutral";
}
function renderMultilineText(value: string): string {
    return escapeHtml(value).replace(/\n/g, "<br>");
}
function sanitizeClassName(value: string): string {
    return value
        .split(/\s+/)
        .map((part) => part.replace(/[^a-zA-Z0-9_-]/g, ""))
        .filter(Boolean)
        .join(" ");
}
export function renderPageSection(title: string, body: string, opts?: {
    pageBreakBefore?: boolean;
    className?: string;
}): string {
    const extraClass = opts?.className
        ? ` ${escapeHtml(sanitizeClassName(opts.className))}`
        : "";
    return `
    <section class="report-section${opts?.pageBreakBefore ? " page-break-before" : ""}${extraClass}">
      <div class="report-page">
        <div class="section-sheet">
          <header class="section-heading">
            <div class="section-kicker">
              <span>PROOVRA-Verifizierungsbericht</span>
            </div>
            <h2 class="section-title">${escapeHtml(title)}</h2>
          </header>

          <div class="section-body">
            ${body}
          </div>
        </div>
      </div>
    </section>
  `;
}
export function renderCallout(callout: CalloutModel): string {
    return `
    <div class="callout${toneClass(callout.tone)}">
      <div class="callout-title">${escapeHtml(callout.title)}</div>
      <div class="callout-body">${renderMultilineText(callout.body)}</div>
    </div>
  `;
}
export function renderKeyValueGrid(rows: KeyValueRow[]): string {
    if (rows.length === 0)
        return "";
    return `
    <div class="kv-grid">
      ${rows
        .map((row) => `
            <div class="kv-item">
              <div class="kv-label">${escapeHtml(row.label)}</div>
              <div class="kv-value">${renderMultilineText(row.value)}</div>
            </div>
          `)
        .join("")}
    </div>
  `;
}
/**
 * Unified enterprise field-card grid. Renders an optional accent title above
 * the SAME two-column field-card grid used by the Web Capture Executive
 * Summary (`renderKeyValueGrid` → `.kv-grid`/`.kv-item`/`.kv-label`/
 * `.kv-value`). This is the single helper for label-above-value metadata
 * grids (Evidence Acquisition, Camera/EXIF, etc.) so every surface matches.
 *
 * Contract:
 *   - null / empty / "N/A" / "UNKNOWN" values are dropped (no empty cards).
 *   - returns "" when nothing meaningful remains (never an empty section).
 *   - each card is break-inside:avoid; the grid itself may flow across pages
 *     (both inherited from `.kv-grid` CSS) — no clipped rows, no footer
 *     overlap, no half-split cards.
 */
export function renderFieldGrid(fields: ReadonlyArray<{
    label: string;
    value: string | null | undefined;
}>, opts?: {
    title?: string;
    className?: string;
}): string {
    const rows: KeyValueRow[] = [];
    for (const f of fields) {
        const value = (f.value ?? "").toString().trim();
        if (!value)
            continue;
        const upper = value.toUpperCase();
        if (upper === "N/A" || upper === "UNKNOWN")
            continue;
        rows.push({ label: f.label, value });
    }
    if (rows.length === 0)
        return "";
    const titleHtml = opts?.title
        ? `<h3 class="field-grid-title subsection-title">${escapeHtml(opts.title)}</h3>`
        : "";
    const extraClass = opts?.className
        ? ` ${escapeHtml(sanitizeClassName(opts.className))}`
        : "";
    return `<section class="field-grid-section${extraClass}">${titleHtml}${renderKeyValueGrid(rows)}</section>`;
}
export function renderBulletList(items: string[]): string {
    if (items.length === 0)
        return "";
    return `
    <ul class="bullet-list">
      ${items.map((item) => `<li><span>${escapeHtml(item)}</span></li>`).join("")}
    </ul>
  `;
}
export function renderMonoBlock(label: string, value: string): string {
    return `
    <div class="mono-block">
      <div class="mono-label">${escapeHtml(label)}</div>
      <pre class="mono-value">${escapeHtml(value)}</pre>
    </div>
  `;
}
export function renderInlineQrBlock(dataUrl: string | null | undefined, label: string): string {
    if (!dataUrl) {
        return `
      <div class="qr-inline-block">
        <div class="cover-verify-placeholder">QR-Code nicht verf\u00FCgbar</div>
        <div class="qr-inline-label">${escapeHtml(label)}</div>
      </div>
    `;
    }
    return `
    <div class="qr-inline-block">
      <img src="${dataUrl}" alt="${escapeHtml(label)}" />
      <div class="qr-inline-label">${escapeHtml(label)}</div>
    </div>
  `;
}
/**
 * THE EIGHT EVIDENCE SIGNALS (signal-cards.ts), in the original two-column
 * grid: label and status word, the card's headline, one supporting sentence.
 */
export function renderSignalCardGrid(cards: readonly SignalCard[]): string {
    return `
    <div class="trust-signal-grid" data-evidence-signals="${cards.length}">
      ${cards
        .map((card) => `
            <article class="trust-signal-card tone-${card.tone}" data-signal="${escapeHtml(card.key)}" data-signal-status="${escapeHtml(card.status)}">
              <div class="trust-signal-mark">${escapeHtml(card.mark)}</div>
              <div class="trust-signal-content">
                <div class="trust-signal-top">
                  <div class="trust-signal-label">${escapeHtml(card.label)}</div>
                  <div class="trust-signal-score">${escapeHtml(card.status)}</div>
                </div>
                <div class="trust-signal-summary">${escapeHtml(card.title)}</div>
                <div class="trust-signal-detail">${escapeHtml(card.sentence)}</div>
              </div>
            </article>
          `)
        .join("")}
    </div>
  `;
}
