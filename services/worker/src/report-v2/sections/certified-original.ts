import type { ReportViewModel } from "../types.js";
import { escapeHtml } from "../formatters.js";

/** Issuance facts preserved in the appendix; the QR panel never grows with part count. */
export function renderCertifiedOriginalDetails(certified: ReportViewModel["certifiedOriginal"]): string {
  if (!certified) return "";
  const versions = certified.objectVersionIds;
  // Keep the existing bounded presentation of version references. Large
  // inventories remain in the custody chain/package, not hundreds of PDF rows.
  const versionText = versions.length <= 3
    ? `stored object version${versions.length === 1 ? "" : "s"} ${versions.map(value => value ?? "unversioned").join(", ")}`
    : `${versions.length} stored object versions, one per preserved item, recorded in the custody chain`;
  return `<div class="callout tone-neutral" data-certified-original>
    <div class="callout-title">Stored Original Verification</div>
    <div class="callout-body">
      Certifies the original with SHA-256 ${escapeHtml(certified.recordedSha256)}
      (${escapeHtml(versionText)}), re-read from storage and matched to the signed fingerprint at ${escapeHtml(certified.rereadAtUtc)}.
      Later changes to the stored object are not covered by this report; check Public Verify for its current state.
    </div>
  </div>`;
}
