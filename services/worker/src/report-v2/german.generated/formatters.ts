// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import { maskPublicEmail } from "@proovra/shared";
export const maskEmail = maskPublicEmail;
export function safe(value: string | null | undefined, fallback = "N/A"): string {
    const t = typeof value === "string" ? value.trim() : "";
    return t ? t : fallback;
}
export function safeBooleanLabel(value: boolean | null | undefined, trueLabel = "Ja", falseLabel = "Nein", unknownLabel = "N/A"): string {
    if (value === true)
        return trueLabel;
    if (value === false)
        return falseLabel;
    return unknownLabel;
}
export function redactIdentifier(value: string | null | undefined, visible = 6): string {
    const t = safe(value, "");
    if (!t)
        return "Im externen Bericht nicht enthalten";
    if (t.length <= visible * 2 + 3)
        return t;
    return `${t.slice(0, visible)}[redacted-middle]${t.slice(-visible)}`;
}
/**
 * THE REFERENCE A REPORT PRINTS (2026-10-20, AUD-18): the record's permanent
 * verification reference (`pvr_…`) — the identifier Public Verify answers to.
 * The internal evidence UUID is never printed: it is not a public name, and a
 * UUID link opened Public Verify during the legacy grace window. Anything that
 * is not a verification reference reads "Not recorded".
 */
export function buildPublicVerificationReference(verificationRef: string | null | undefined): string {
    const t = safe(verificationRef, "");
    return /^pvr_[A-Za-z0-9_-]{8,}$/.test(t) ? t : "Nicht erfasst";
}
export function buildPublicSigningKeyReference(keyId: string | null | undefined, version: number | null | undefined): string {
    const id = safe(keyId, "");
    if (!id)
        return "Nicht erfasst";
    const publicRef = id
        .replace(/^dw_/, "")
        .replace(/_kms$/i, "")
        .replace(/_/g, "-");
    return version ? `${publicRef} / v${version}` : publicRef;
}
export function formatBytesHuman(bytesStr: string | null): string {
    const n = bytesStr ? Number(bytesStr) : Number.NaN;
    if (!Number.isFinite(n) || n <= 0)
        return "N/A";
    const units = ["B", "KB", "MB", "GB", "TB"] as const;
    let idx = 0;
    let v = n;
    while (v >= 1024 && idx < units.length - 1) {
        v /= 1024;
        idx++;
    }
    return `${v.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}
export function escapeHtml(input: string | null | undefined): string {
    const value = input ?? "";
    return value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}
export function normalizeTimestampFailureReason(reason: string | null | undefined): string {
    const text = safe(reason, "").toLowerCase();
    if (!text) {
        return "Ein vertrauensw\u00FCrdiger Zeitstempel konnte nicht erlangt werden; eine manuelle Pr\u00FCfung ist erforderlich.";
    }
    if (text.includes("quota") || text.includes("limit")) {
        return "Ein vertrauensw\u00FCrdiger Zeitstempel konnte wegen \u00DCberschreitung des Anbieterkontingents nicht erlangt werden.";
    }
    if (text.includes("403") || text.includes("forbidden")) {
        return "Ein vertrauensw\u00FCrdiger Zeitstempel konnte wegen Zugriffsbeschr\u00E4nkungen des Anbieters nicht erlangt werden.";
    }
    if (text.includes("401") || text.includes("unauthorized")) {
        return "Der Anbieter hat die Anfrage nach einem vertrauensw\u00FCrdigen Zeitstempel nicht autorisiert.";
    }
    if (text.includes("timeout") || text.includes("timed out")) {
        return "Die Anfrage nach einem vertrauensw\u00FCrdigen Zeitstempel \u00FCberschritt beim Kontakt mit dem Anbieter die Zeitgrenze.";
    }
    if (text.includes("econnrefused") ||
        text.includes("enotfound") ||
        text.includes("network") ||
        text.includes("connection")) {
        return "Die Anfrage nach einem vertrauensw\u00FCrdigen Zeitstempel schlug fehl, weil der Zeitstempelanbieter nicht erreichbar war.";
    }
    return "Ein vertrauensw\u00FCrdiger Zeitstempel konnte nicht erlangt werden; eine manuelle Pr\u00FCfung ist erforderlich.";
}
