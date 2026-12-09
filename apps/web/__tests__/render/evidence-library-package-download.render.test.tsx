import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// Run the actual Library page/action; visual children and account shell are
// seams so the regression concerns downloading, not unrelated page styling.
const H = vi.hoisted(() => ({ api: vi.fn(), toast: vi.fn(), refuse: false }));
vi.mock("../../lib/api", () => ({ apiFetch: (...a: unknown[]) => H.api(...a), readApiToken: () => null, apiBaseUrl: () => "https://api.test.invalid" }));
vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }));
vi.mock("lucide-react", () => ({ X: () => null }));
vi.mock("../../components/ui", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <>{children}</>, useToast: () => ({ addToast: H.toast }) }));
vi.mock("../../components/navigation/PageRouteGate", () => ({ PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("../../lib/platform-context", () => ({ useActiveSpaceId: () => "space-1", usePlanFeatureGate: () => true, usePlatformContext: () => ({ envelope: null, contextGeneration: 1 }) }));
vi.mock("../../app/(app)/evidence/lib/useInspectorHost", () => ({ useInspectorHost: () => ({ inspectorOpen: true, compactInspector: false, openInspector: () => {}, dismissInspector: () => {} }) }));
vi.mock("../../app/(app)/evidence/components/EvidenceLibraryHeader", () => ({ EvidenceLibraryHeader: () => null }));
vi.mock("../../app/(app)/evidence/components/EvidenceMetrics", () => ({ EvidenceMetrics: () => null }));
vi.mock("../../app/(app)/evidence/components/EvidenceFilters", () => ({ EvidenceFilters: () => null }));
vi.mock("../../app/(app)/evidence/components/SavedViewsMenu", () => ({ SavedViewsMenu: () => null }));
vi.mock("../../app/(app)/evidence/components/BulkActionsToolbar", () => ({ BulkActionsToolbar: () => null }));
vi.mock("../../app/(app)/evidence/components/EvidenceList", () => ({ EvidenceList: ({ items, onSelect }: { items: Array<{ id: string }>; onSelect: (id: string) => void }) => <>{items.map(item => <button key={item.id} onClick={() => onSelect(item.id)}>Select evidence</button>)}</> }));
vi.mock("../../app/(app)/evidence/components/QueueSelectionPreview", () => ({ QueueSelectionPreview: ({ item, onDownloadVerificationPackage }: { item: unknown; onDownloadVerificationPackage: () => void }) => <button disabled={!item} onClick={onDownloadVerificationPackage}>Download package from Library</button> }));

import EvidenceLibraryPage from "../../app/(app)/evidence/page";

beforeEach(() => {
  H.refuse = false; H.toast.mockReset(); H.api.mockReset();
  H.api.mockImplementation(async (url: string) => {
    const path = url.split("?")[0];
    if (path === "/v1/evidence") return { items: [{ id: "ev-1", status: "REPORTED", type: "DOCUMENT", createdAtUtc: "2026-01-01T00:00:00Z" }], totalCount: 1, pageInfo: { hasMore: false, nextCursor: null } };
    if (path === "/v1/evidence/ev-1/verification-package") {
      if (H.refuse) throw Error("package request refused");
      return { url: "https://storage.example.test/pkg.zip?versionId=pinned" };
    }
    if (path === "/v1/cases" || path === "/v1/evidence/saved-views") return { items: [] };
    return {};
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function selectEvidence() {
  render(<EvidenceLibraryPage />);
  fireEvent.click(await screen.findByText("Select evidence"));
  await waitFor(() => expect((screen.getByText("Download package from Library") as HTMLButtonElement).disabled).toBe(false));
}

describe("Library verification package delivery", () => {
  it("requests the package only on download and starts attachment delivery without a new tab", async () => {
    const opened = vi.spyOn(window, "open");
    const clicks: Array<{ href: string; target: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicks.push({ href: this.href, target: this.target }); });
    await selectEvidence();
    expect(H.api.mock.calls.filter(([url]) => url.endsWith('/verification-package'))).toHaveLength(0);
    fireEvent.click(screen.getByText("Download package from Library"));
    await waitFor(() => expect(clicks).toEqual([{ href: "https://storage.example.test/pkg.zip?versionId=pinned", target: "_self" }]));
    expect(opened).not.toHaveBeenCalled();
    expect(H.toast).toHaveBeenCalledWith("Verification package download requested", "success");
  });
  it("keeps the page and reports the failure when authorization/link retrieval fails", async () => {
    H.refuse = true;
    const opened = vi.spyOn(window, "open");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await selectEvidence(); fireEvent.click(screen.getByText("Download package from Library"));
    await waitFor(() => expect(H.toast).toHaveBeenCalledWith("Failed to download verification package", "error"));
    expect(opened).not.toHaveBeenCalled(); expect(click).not.toHaveBeenCalled();
  });
});
