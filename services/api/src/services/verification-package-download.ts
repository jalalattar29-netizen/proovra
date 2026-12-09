import { safeAttachmentContentDisposition } from "@proovra/shared";

/** Transport headers only: never changes the preserved ZIP or its version. */
export function packageDownloadResponseHeaders(evidenceId: string, version: number, external = false) {
  const filename = `${external ? "external-disclosure-package" : "verification-package"}-${evidenceId}-v${version}.zip`;
  return {
    responseContentType: "application/zip",
    responseContentDisposition: safeAttachmentContentDisposition(filename),
  };
}
