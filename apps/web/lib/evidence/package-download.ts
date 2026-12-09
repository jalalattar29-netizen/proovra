/**
 * Delegate attachment delivery to the browser's download manager. The API
 * signs Content-Disposition: attachment into package URLs. No blob buffering,
 * cross-origin fetch, popup or iframe is needed for a ZIP download.
 */
export function startPackageDownload(url: string, filename: string, doc: Document = document): void {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Unsupported package download URL.");
  }
  const anchor = doc.createElement("a");
  anchor.href = parsed.href;
  anchor.download = filename;
  anchor.target = "_self";
  anchor.referrerPolicy = "no-referrer";
  anchor.rel = "noreferrer";
  anchor.hidden = true;
  doc.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
  }
}
