import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";

/**
 * F-P1-04 — a report opened from Evidence Detail opens its tab IN
 * the click (before the API await) and points it at the minted URL; a tab the
 * browser blocked is SAID, and a refusal closes the blank tab.
 *
 * RED on the pre-remediation tree: `window.open(url, "_blank", "noopener…")`
 * ran only after `await apiFetch(...)` (no tab at click time), its result was
 * never read, and a blocked tab was a silent no-op.
 *
 * Browser popup policy itself (Safari / iOS user-activation after an await) is
 * EXTERNALLY-UNVERIFIED in jsdom; what is proved is the ordering and the
 * observable outcome.
 */
const apiFetch = vi.fn();
vi.mock("../../lib/api", () => ({
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  readApiToken: () => null,
  apiBaseUrl: () => "https://api.test.invalid",
  ApiError: class ApiError extends Error {},
}));
vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));

import { useEvidenceArtifactActions } from "../../app/(app)/evidence/[id]/_hooks/useEvidenceArtifactActions";
import {
  ARTIFACT_WINDOW_BLOCKED_MESSAGE,
  openPendingArtifactWindow,
} from "../../lib/evidence/artifact-window";

type FakeTab = { closed: boolean; opener: unknown; location: { replace: ReturnType<typeof vi.fn> }; close: ReturnType<typeof vi.fn> };
function fakeTab(): FakeTab {
  const tab: FakeTab = {
    closed: false,
    opener: { the: "app" },
    location: { replace: vi.fn() },
    close: vi.fn(() => {
      tab.closed = true;
    }),
  };
  return tab;
}

let openSpy: MockInstance<typeof window.open>;
beforeEach(() => {
  apiFetch.mockReset();
});
afterEach(() => {
  openSpy?.mockRestore();
  cleanup();
});

function hook() {
  const addToast = vi.fn();
  const { result } = renderHook(() =>
    useEvidenceArtifactActions({ evidenceId: "ev-1", addToast, reloadWorkspace: () => {} }),
  );
  return { result, addToast };
}

describe("F-P1-04 — report opened in the click", () => {
  it("opens a blank tab BEFORE the API answers, cuts the opener, then sends it to the minted URL", async () => {
    const tab = fakeTab();
    openSpy = vi.spyOn(window, "open").mockImplementation(() => tab as unknown as Window);
    let answer!: (v: unknown) => void;
    apiFetch.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const { result, addToast } = hook();
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.downloadReport();
    });
    // Synchronously in the click: the tab exists while the request is in flight.
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy.mock.calls[0]?.slice(0, 2)).toEqual(["", "_blank"]);
    expect(tab.opener).toBeNull();
    expect(tab.location.replace).not.toHaveBeenCalled();
    await act(async () => {
      answer({ url: "https://files.test/report.pdf" });
      await pending;
    });
    expect(tab.location.replace).toHaveBeenCalledWith("https://files.test/report.pdf");
    expect(addToast).not.toHaveBeenCalled();
  });

  it("a blocked tab is said, not a silent no-op", async () => {
    openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    apiFetch.mockResolvedValueOnce({ url: "https://files.test/report.pdf" });
    const { result, addToast } = hook();
    await act(async () => {
      await result.current.downloadReport();
    });
    expect(addToast).toHaveBeenCalledWith(ARTIFACT_WINDOW_BLOCKED_MESSAGE, "error");
  });

  it("a refusal closes the blank tab and says the refusal", async () => {
    const tab = fakeTab();
    openSpy = vi.spyOn(window, "open").mockImplementation(() => tab as unknown as Window);
    apiFetch.mockRejectedValueOnce(Object.assign(new Error("x"), { statusCode: 404 }));
    const { result, addToast } = hook();
    await act(async () => {
      await result.current.downloadReport();
    });
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.replace).not.toHaveBeenCalled();
    expect(addToast).toHaveBeenCalledTimes(1);
    expect(addToast.mock.calls[0]?.[0]).toMatch(/no report/i);
  });

  it("a report version is opened the same way", async () => {
    const tab = fakeTab();
    openSpy = vi.spyOn(window, "open").mockImplementation(() => tab as unknown as Window);
    apiFetch.mockResolvedValueOnce({ url: "https://files.test/report-v2.pdf" });
    const { result } = hook();
    await act(async () => {
      await result.current.downloadReportVersion(2);
    });
    expect(openSpy.mock.calls[0]?.slice(0, 2)).toEqual(["", "_blank"]);
    expect(tab.location.replace).toHaveBeenCalledWith("https://files.test/report-v2.pdf");
  });
});

describe("package download stays in the current page", () => {
  for (const [action, expectedPath, name] of [
    ["latest", "/v1/evidence/ev-1/verification-package", "verification-package-ev-1.zip"],
    ["version", "/v1/evidence/ev-1/verification-packages/2", "verification-package-ev-1-v2.zip"],
    ["external", "/v1/evidence/ev-1/verification-packages/2/external-disclosure", "external-disclosure-package-ev-1-v2.zip"],
  ] as const) {
    it(`${action}: hands the minted URL to native delivery without a popup or blob fetch`, async () => {
      openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
      let answer!: (v: unknown) => void;
      apiFetch.mockReturnValueOnce(new Promise(r => { answer = r; }));
      const clicks: Array<{ href: string; target: string; name: string }> = [];
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        clicks.push({ href: this.href, target: this.target, name: this.download });
      });
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      try {
        const { result, addToast } = hook();
        let pending!: Promise<void>;
        act(() => {
          pending = action === "latest" ? result.current.downloadVerificationPackage()
            : action === "version" ? result.current.downloadVerificationPackageVersion(2)
            : result.current.downloadExternalDisclosurePackageVersion(2);
        });
        expect(openSpy).not.toHaveBeenCalled();
        expect(clicks).toEqual([]);
        await act(async () => { answer({ url: "https://files.test/pkg.zip?versionId=pinned" }); await pending; });
        expect(apiFetch).toHaveBeenCalledWith(expectedPath);
        expect(clicks).toEqual([{ href: "https://files.test/pkg.zip?versionId=pinned", target: "_self", name }]);
        expect(openSpy).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(document.querySelector('a[download]')).toBeNull();
        expect(addToast).not.toHaveBeenCalled();
      } finally { click.mockRestore(); fetchSpy.mockRestore(); }
    });
  }

  it("a refused package request creates neither a tab nor a download", async () => {
    openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    apiFetch.mockRejectedValueOnce(Object.assign(new Error("missing"), { statusCode: 404 }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      const { result, addToast } = hook();
      await act(async () => { await result.current.downloadVerificationPackage(); });
      expect(openSpy).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
      expect(addToast).toHaveBeenCalledTimes(1);
    } finally { click.mockRestore(); }
  });
});

describe("artifact-window (unit)", () => {
  it("a tab the person closed before the URL arrived is left alone (no notice)", () => {
    const tab = fakeTab();
    openSpy = vi.spyOn(window, "open").mockImplementation(() => tab as unknown as Window);
    const pending = openPendingArtifactWindow();
    tab.closed = true;
    expect(pending.assign("https://files.test/x.pdf")).toBe("closed");
    expect(tab.location.replace).not.toHaveBeenCalled();
  });
});
