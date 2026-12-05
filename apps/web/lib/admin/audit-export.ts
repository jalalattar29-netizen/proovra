/**
 * OA-15 — DOWNLOADING THE ADMIN AUDIT EXPORT, ALL OF IT, AND SAYING SO.
 *
 * `GET /v1/admin/audit-log/export` returns up to a fixed number of rows per
 * request and states, in response headers, how many it returned, whether it
 * stopped at that limit and the cursor that continues. This follows the cursor
 * until the server says there is no more (or a part limit is reached), joins
 * the parts into one CSV with one header row, and reports honestly whether the
 * file is complete.
 *
 * The page used to read this response as JSON — it is text/csv, so the body
 * was dropped and the downloaded file was empty — and to announce "exported"
 * whatever came back. The request is injected (`fetchPart`) so this is the
 * page's logic without the page.
 */
export const ADMIN_AUDIT_EXPORT_HEADERS = {
  rows: "x-proovra-export-rows",
  truncated: "x-proovra-export-truncated",
  nextCursor: "x-proovra-export-next-cursor",
} as const;

/** Parts one download follows before stopping and saying the file is partial. */
export const ADMIN_AUDIT_EXPORT_MAX_PARTS = 10;

export type AdminAuditExportPart = {
  body: string;
  /** Rows the server says this part carries; null when the header was not readable. */
  rows: number | null;
  truncated: boolean;
  nextCursor: string | null;
};

export type AdminAuditExportResult = {
  csv: string;
  /** Total data rows, or null when any part did not state its count. */
  rows: number | null;
  /** False when rows matching the filters were left out of the file. */
  complete: boolean;
  parts: number;
};

/** Read one part's statement about itself from its response headers. */
export function readAdminAuditExportHeaders(headers: { get(name: string): string | null }): {
  rows: number | null;
  truncated: boolean;
  nextCursor: string | null;
} {
  const rawRows = headers.get(ADMIN_AUDIT_EXPORT_HEADERS.rows);
  const rows = rawRows !== null && /^\d+$/.test(rawRows.trim()) ? Number(rawRows.trim()) : null;
  const next = (headers.get(ADMIN_AUDIT_EXPORT_HEADERS.nextCursor) ?? "").trim();
  return {
    rows,
    truncated: headers.get(ADMIN_AUDIT_EXPORT_HEADERS.truncated) === "true",
    nextCursor: next.length > 0 ? next : null,
  };
}

export async function downloadAdminAuditExport(
  fetchPart: (cursor: string | null) => Promise<AdminAuditExportPart>,
  maxParts: number = ADMIN_AUDIT_EXPORT_MAX_PARTS,
): Promise<AdminAuditExportResult> {
  const chunks: string[] = [];
  let rows: number | null = 0;
  let cursor: string | null = null;
  let complete = true;
  let parts = 0;
  for (;;) {
    const part = await fetchPart(cursor);
    parts += 1;
    if (parts === 1) {
      chunks.push(part.body);
    } else {
      // Later parts repeat the header row; the file has one.
      const firstBreak = part.body.indexOf("\r\n");
      const data = firstBreak === -1 ? "" : part.body.slice(firstBreak + 2);
      if (data.length > 0) chunks.push(data);
    }
    rows = rows === null || part.rows === null ? null : rows + part.rows;
    if (!part.truncated) break;
    if (!part.nextCursor || parts >= maxParts) {
      complete = false;
      break;
    }
    cursor = part.nextCursor;
  }
  return { csv: chunks.join("\r\n"), rows, complete, parts };
}

/** The sentence the operator is shown once the file is saved. */
export function adminAuditExportSummary(result: AdminAuditExportResult): {
  message: string;
  tone: "success" | "info";
} {
  const count =
    result.rows === null ? "" : `${result.rows.toLocaleString("en-US")} row${result.rows === 1 ? "" : "s"}`;
  if (!result.complete) {
    return {
      tone: "info",
      message: `Partial export: the file holds the newest ${count || "rows"} matching these filters, and older rows were left out. Narrow the filters or the dates to export the rest.`,
    };
  }
  if (result.rows === 0) {
    return { tone: "info", message: "No audit rows match these filters. The file holds only the column headings." };
  }
  return {
    tone: "success",
    message: count ? `Audit log exported: ${count} matching these filters.` : "Audit log exported.",
  };
}
