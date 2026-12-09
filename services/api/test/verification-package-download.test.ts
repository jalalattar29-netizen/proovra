import { describe, expect, it } from "vitest";
import { packageDownloadResponseHeaders } from "../src/services/verification-package-download.js";

const id = "2fcf776c-a553-4c68-a25d-4034a37db4f3";
describe("verification package delivery headers", () => {
  it.each([false, true])("forces ZIP attachment delivery, external=%s", external => {
    const headers = packageDownloadResponseHeaders(id, 2, external);
    expect(headers.responseContentType).toBe("application/zip");
    expect(headers.responseContentDisposition).toMatch(/^attachment;/);
    expect(headers.responseContentDisposition).toContain(`${external ? "external-disclosure-package" : "verification-package"}-${id}-v2.zip`);
    expect(headers.responseContentDisposition).not.toContain("inline");
  });
  it("prevents filename input from adding response headers", () => {
    const headers = packageDownloadResponseHeaders('record"\r\nX-Test: yes', 2);
    expect(headers.responseContentDisposition).not.toMatch(/[\r\n]/);
  });
});
