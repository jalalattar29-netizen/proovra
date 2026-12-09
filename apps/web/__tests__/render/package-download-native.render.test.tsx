import { afterEach, describe, expect, it, vi } from "vitest";
import { startPackageDownload } from "../../lib/evidence/package-download";

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; });

describe("native ZIP download request", () => {
  it("keeps the complete signed URL and uses the existing browsing context without a popup", () => {
    const url = "https://storage.example.test/pkg.zip?versionId=exact%2Bversion&X-Amz-Signature=abc";
    const open = vi.spyOn(window, "open");
    const fetch = vi.spyOn(globalThis, "fetch");
    const captured: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { captured.push(this); });
    startPackageDownload(url, "package.zip");
    expect(captured).toHaveLength(1);
    const anchor = captured[0];
    expect(anchor.href).toBe(url);
    expect(anchor.target).toBe("_self");
    expect(anchor.download).toBe("package.zip");
    expect(anchor.referrerPolicy).toBe("no-referrer");
    expect(anchor.isConnected).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["javascript:alert(1)", "data:text/html,test", "file:///tmp/test", "not an absolute URL"])("rejects a non-HTTP download URL: %s", url => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click");
    expect(() => startPackageDownload(url, "package.zip")).toThrow();
    expect(click).not.toHaveBeenCalled();
    expect(document.querySelector('a')).toBeNull();
  });

  it("cleans up the request element if browser handoff throws", () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => { throw Error("handoff failed"); });
    expect(() => startPackageDownload("https://storage.example.test/pkg.zip", "package.zip")).toThrow("handoff failed");
    expect(document.querySelector('a')).toBeNull();
  });
});
