import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleContext, type LocaleContextValue } from "../../lib/locale-context";
import { ownedPresentationText, useOwnedPresentationCopy } from "../../lib/owned-presentation-copy";

const state = vi.hoisted(() => ({
  context: { state: { name: "READY" }, envelope: { recoveryActions: [] as {id: string; label: string; href: string | null}[], diagnostics: {requestId: "synthetic-request"} }, refresh: vi.fn() },
  api: vi.fn(), lookup: vi.fn(), open: vi.fn(),
}));
vi.mock("../../lib/platform-context/PlatformContextProvider", () => ({usePlatformContext: () => state.context}));
vi.mock("../../lib/api", () => ({ apiFetch: state.api }));
vi.mock("../../lib/reviewer-workspace/reviewer-api", () => ({
  inferRedactionArtifactKind: (mime: string | null) => mime === "application/pdf" ? "PDF" : null,
  lookupRedactionProjectForEvidence: state.lookup,
  openRedactionProjectForEvidence: state.open,
}));
vi.mock("../../app/(app)/evidence/components/StructuredSnapshot", () => ({StructuredSnapshot: ({data}: {data: unknown}) => <pre data-synthetic-snapshot>{JSON.stringify(data)}</pre>}));
vi.mock("next/navigation", () => ({useSearchParams: () => new URLSearchParams(), useRouter: () => ({replace: vi.fn(), push: vi.fn()}), usePathname: () => "/auth/verify-email"}));
vi.mock("../../app/providers", () => ({useAuth: () => ({setToken: vi.fn()})}));
vi.mock("../../components/marketing/MarketingHeader", () => ({MarketingHeader: () => null}));
vi.mock("../../components/mfa-recovery/MfaRecoveryRequestPanel", () => ({MfaRecoveryRequestPanel: () => null}));
vi.mock("../../components/navigation/MainLandmarkContext", () => ({useMainLandmarkOwned: () => true}));

import {HeroV2} from "../../components/marketing/hero-v2/HeroV2";
import VerifyEmailPage from "../../app/auth/verify-email/page";
import {ComparisonPanel} from "../../app/(app)/evidence/components/ComparisonPanel";
import {WorkspaceRecoveryPanel} from "../../lib/platform-context/WorkspaceRecoveryPanel";
import {ContentPreviewSurface} from "../../app/verify/[token]/VerifyContentReview";
import type {VerifyEvidenceAsset} from "../../app/verify/[token]/_verify-types";
import {LifecycleSectionBoundary} from "../../app/(app)/evidence-lifecycle/_shared";
import {SidePaneEvidence} from "../../components/reviewer-workspace/SidePaneEvidence";
import {SidePaneReport} from "../../components/reviewer-workspace/SidePaneReport";
import {SidePaneExtractedTexts} from "../../components/reviewer-workspace/SidePaneExtractedTexts";
import {AnnotationPanel} from "../../components/reviewer-workspace/AnnotationPanel";
import {RunbookCodeBlock} from "../../lib/runbooks/CodeBlock";

type Language = "en" | "de";
function frame(locale: Language, node: React.ReactNode) {
  return <LocaleContext.Provider value={{locale, mode: "manual", isRTL: false, setLocale: vi.fn(), setLocaleMode: vi.fn(), t: (key: string) => key} as LocaleContextValue}>{node}</LocaleContext.Provider>;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => { state.api.mockReset(); state.lookup.mockReset(); state.open.mockReset(); state.context.refresh.mockReset(); state.context.envelope.recoveryActions = []; });

it("updates the display locale without replacing the translator or translating customer strings", () => {
  const copies: ReturnType<typeof useOwnedPresentationCopy>[] = [];
  function Probe() { const copy = useOwnedPresentationCopy(); copies.push(copy); return <><p>{copy.text("Report")}</p><p data-customer>Report</p></>; }
  const view = render(frame("de", <Probe/>)); expect(screen.getByText("Bericht")).toBeTruthy();
  view.rerender(frame("en", <Probe/>)); expect(copies[0]).toBe(copies[1]); expect(copies[0].text("Report")).toBe("Report");
  view.rerender(frame("de", <Probe/>)); expect(view.container.querySelector("[data-customer]")?.textContent).toBe("Report");
});

describe.each(["en", "de"] as const)("owned presentation in %s", (locale) => {
  const text = (value: Parameters<typeof ownedPresentationText>[0]) => ownedPresentationText(value, locale);
  it("translates each hero fragment at its source", () => {
    const view = render(frame(locale, <HeroV2/>));
    for (const phrase of ["Independent verification", "with full evidence details", "Generate detailed reports", "with verification materials", "Share with clients, authorities", "or stakeholders", "Workspaces, permissions", "and audit trails"] as const) {
      expect(view.container.textContent).toContain(text(phrase));
      if (locale === "de") expect(view.container.textContent).not.toContain(phrase);
    }
  });
  it("localizes the actual email-verification back link", () => {
    render(frame(locale, <VerifyEmailPage/>)); expect(screen.getByRole("link", {name: text("Back to sign in")})).toHaveProperty("pathname", "/login");
  });
  it("localizes comparison cards and leaves metadata untouched", async () => {
    const payload = {original: {customerTitle: "Report", fileName: "Not recorded.pdf"}, previewRepresentation: null, reportArtifact: {}, verificationPackage: null, mismatchFlags: {}};
    state.api.mockResolvedValue(payload);
    const view = render(frame(locale, <ComparisonPanel evidenceId="synthetic-evidence"/>));
    const details = view.container.querySelector("details")!; details.open = true; fireEvent(details, new Event("toggle"));
    await screen.findByText(text("Original record")); expect(screen.getAllByText(text("Comparison not available.")).length).toBe(2);
    expect(screen.getAllByText(text("Technical details")).length).toBe(2);
    expect(view.container.querySelector("[data-synthetic-snapshot]")?.textContent).toBe(JSON.stringify(payload.original));
    expect(state.api).toHaveBeenCalledWith("/v1/evidence/synthetic-evidence/comparison");
  });
  it("shows a mismatch card only when the comparison records an actual flag", async () => {
    const view = render(frame(locale, <ComparisonPanel evidenceId="no-flags"/>));
    const details = view.container.querySelector("details")!;
    state.api.mockResolvedValue({original: null, previewRepresentation: null, reportArtifact: null, verificationPackage: null, mismatchFlags: {originalVsRecordedHash: null, previewVsOriginal: undefined}});
    details.open = true; fireEvent(details, new Event("toggle"));
    await screen.findByText(text("Original record"));
    expect(screen.queryByText(text("Mismatch flags"))).toBeNull();
    state.api.mockResolvedValue({original: {mimeType: "application/pdf"}, previewRepresentation: null, reportArtifact: null, verificationPackage: null, mismatchFlags: {originalVsRecordedHash: true}});
    view.rerender(frame(locale, <ComparisonPanel evidenceId="with-flags"/>));
    expect(await screen.findByText(text("Mismatch flags"))).toBeTruthy();
    const card = view.container.querySelector('[data-comparison-card="Original record"]')!;
    const summary = card.querySelector("p")!;
    const disclosure = card.querySelector<HTMLDetailsElement>("details[data-comparison-technical-details]")!;
    expect(summary.textContent).toContain("application/pdf");
    expect(disclosure.open).toBe(false);
    expect(disclosure.querySelector("summary")?.textContent?.trim()).toBe(text("Technical details"));
    expect(summary.compareDocumentPosition(disclosure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it("localizes workspace recovery and preserves action routes and retry", () => {
    state.context.envelope.recoveryActions = [{id: "create_team", label: "Create or join a team", href: "/teams"}, {id: "retry", label: "Retry", href: null}, {id: "future", label: "Report", href: "/settings"}];
    render(frame(locale, <WorkspaceRecoveryPanel/>));
    expect(screen.getByText(text("Workspace setup required"))).toBeTruthy(); expect(screen.getByText(text("Let's get you back into the product"))).toBeTruthy();
    expect(screen.getByRole("link", {name: locale === "de" ? "Team erstellen oder einem Team beitreten" : "Create or join a team"})).toHaveProperty("pathname", "/teams");
    expect(screen.getByRole("link", {name: "Report"})).toHaveProperty("pathname", "/settings");
    fireEvent.click(screen.getByRole("button", {name: text("Retry")})); expect(state.context.refresh).toHaveBeenCalledOnce();
  });
  for (const reason of ["FORBIDDEN", "NOT_FOUND", "ERROR"] as const) it(`localizes evidence and report panes: ${reason}`, () => {
    const retry = vi.fn();
    render(frame(locale, <><SidePaneEvidence evidenceId="e1" state={{phase:"READY", result:{ok:false,reason}}} onRetry={retry}/><SidePaneReport evidenceId="e1" state={{phase:"READY",result:{ok:false,reason}}} onRetry={retry}/></>));
    expect(screen.getByText(text(reason === "ERROR" ? "Could not load evidence preview — please retry." : reason === "FORBIDDEN" ? "Evidence preview not available — you do not have access to this record." : "Evidence preview not available — record could not be found."))).toBeTruthy();
    if (reason === "ERROR") { for (const button of screen.getAllByRole("button", {name:text("Retry")})) fireEvent.click(button); expect(retry).toHaveBeenCalledTimes(2); }
    expect(state.open).not.toHaveBeenCalled();
  });
  it("localizes reviewer loading and empty report states", () => {
    const view = render(frame(locale, <SidePaneReport evidenceId="e1" state={{phase:"LOADING"}} onRetry={vi.fn()}/>));
    expect(screen.getByText(text("Loading…"))).toBeTruthy();
    view.rerender(frame(locale, <SidePaneReport evidenceId="e1" state={{phase:"READY",result:{ok:true,state:{reportAvailable:false,reportPending:false,packageAvailable:false,packagePending:false,packageBlocked:false,reportVersion:null,packageVersion:null,reportGeneratedAtUtc:null,packageGeneratedAtUtc:null}}}} onRetry={vi.fn()}/>));
    expect(screen.getByText(text("No report generated for this evidence yet."))).toBeTruthy();
  });
  it("localizes empty OCR/transcript panes", () => {
    render(frame(locale, <><SidePaneExtractedTexts mode="OCR" state={{phase:"READY",result:{ok:true, rows:[]}}} onRetry={vi.fn()}/><SidePaneExtractedTexts mode="TRANSCRIPT" state={{phase:"READY",result:{ok:true,rows:[]}}} onRetry={vi.fn()}/></>));
    expect(screen.getByText(text("No OCR records for this evidence yet."))).toBeTruthy(); expect(screen.getByText(text("No transcript segments for this evidence yet."))).toBeTruthy();
  });
  it("localizes annotation controls but submits customer reply bytes verbatim", async () => {
    const annotation = {evidenceId:"e1",evidencePartId:null,authorUserId:"u1",x:null,y:null,width:null,height:null,coordinateSpace:"PAGE",updatedAt:"2026-12-17T00:00:00Z",resolvedByUserId:null,id:"a1", parentAnnotationId:null, annotationType:"NOTE", body:"Verification report", createdAt:"2026-12-17T00:00:00Z", resolvedAtUtc:null,pageNumber:null,mediaTimestampMs:null};
    state.api.mockResolvedValue({});
    const view = render(frame(locale, <AnnotationPanel evidenceId="e1" annotations={[annotation]} onChange={vi.fn()}/>));
    expect(screen.getByText("Verification report")).toBeTruthy();
    fireEvent.change(view.container.querySelector("[data-annotation-reply-input]")!, {target:{value:"Report: Approved / Not recorded"}});
    fireEvent.click(screen.getByRole("button", {name:text("Send")}));
    await waitFor(() => expect(state.api).toHaveBeenCalledWith("/v1/reviewer/annotations/a1/reply", {method:"POST",body:JSON.stringify({body:"Report: Approved / Not recorded"})}));
  });
  it("localizes the error boundary and retains retry behavior", () => {
    vi.spyOn(console,"error").mockImplementation(() => {}); const retry = vi.fn(); let fail = true;
    function Child() { if (fail) throw Error("Synthetic boundary proof"); return <p>Report</p>; }
    render(frame(locale, <LifecycleSectionBoundary label="Customer label" onRetry={retry}><Child/></LifecycleSectionBoundary>));
    expect(screen.getByText(text("The surrounding page is still usable. You can"), {exact:false})).toBeTruthy();
    fail=false; fireEvent.click(screen.getByRole("button", {name:text("retry this section")})); expect(retry).toHaveBeenCalledOnce(); expect(screen.getByText("Report")).toBeTruthy();
  });
  it("localizes command controls but preserves the command", () => {
    const body = 'printf "Report / Not recorded"';
    const view = render(frame(locale, <RunbookCodeBlock body={body} lang="bash"/>));
    expect(screen.getByRole("button", {name:text("Copy command")})).toBeTruthy(); expect(view.container.querySelector("code")?.textContent).toBe(body);
  });
});

it("keeps public Verify excerpts and filenames verbatim while localizing the media fallback", () => {
  // Projection fixture contains no storage credentials, signed URL or original bytes.
  const item = {id:"item-1",kind:"text",index:0,isPrimary:true,previewable:true,downloadable:false,label:"Report",originalFileName:"Verification report.txt",viewUrl:null,previewTextExcerpt:"Report / Approved / Not recorded",artifactRole:"primary_evidence"} satisfies VerifyEvidenceAsset;
  const props: React.ComponentProps<typeof ContentPreviewSurface> = {items:[item],primaryItem:item,defaultPreviewItemId:item.id,summary:{itemCount:1},previewPolicy:{contentVisible:false},contentAccessPolicy:{mode:"metadata_only",allowContentView:false},contentExposureDecision:{mode:"metadata_only",allowContentView:false}};
  const view = render(frame("de", <ContentPreviewSurface {...props}/>)); expect(view.container.textContent).toContain(item.previewTextExcerpt); expect(screen.getByText("Report")).toBeTruthy();
  view.rerender(frame("de", <ContentPreviewSurface {...props} items={[]} primaryItem={null} defaultPreviewItemId={null}/>));
  expect(screen.getByText(ownedPresentationText("Evidence content is not directly exposed here","de"))).toBeTruthy();
});
