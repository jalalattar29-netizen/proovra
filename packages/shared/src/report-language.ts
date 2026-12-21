export type ReportLanguage = "en" | "de";
export function normalizeReportLanguage(value: unknown): ReportLanguage { return typeof value === "string" && /^de(?:[-_]|$)/i.test(value.trim()) ? "de" : "en"; }
