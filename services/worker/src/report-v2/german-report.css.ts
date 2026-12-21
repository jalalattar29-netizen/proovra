/** German-only pagination and long-word layout. English CSS stays original. */
export const GERMAN_REPORT_CSS = `
html[lang="de"] .section-heading { break-inside: avoid; page-break-inside: avoid; }
html[lang="de"] .section-kicker { break-after: avoid; page-break-after: avoid; }
html[lang="de"] .section-title { overflow-wrap: anywhere; hyphens: auto; }
html[lang="de"] .workflow-section .report-page { min-height: auto !important; height: auto !important; display: block !important; }
html[lang="de"] .workflow-section .section-sheet,
html[lang="de"] .workflow-section .section-body,
html[lang="de"] .workflow-page { display: block !important; flex: none !important; }
html[lang="de"] .workflow-note-block { margin-top: 8px !important; }
html[lang="de"] .cover-decision-line { flex-direction: column !important; gap: 0.8mm !important; }
html[lang="de"] .cover-decision-label { text-align: center !important; letter-spacing: 0 !important; overflow-wrap: normal !important; hyphens: auto; }
`;
