import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { dict } from "@proovra/shared/i18n";
import { outputActionLabel } from "@proovra/shared";
import type { OutputAction, OutputKind, OutputOperation } from "@proovra/shared";
import { artifactDownloadLabel, DOWNLOAD_REPORT_LABEL, DOWNLOAD_PACKAGE_LABEL } from "../../lib/evidence/generation-labels";
import { LocaleContext } from "../../lib/locale-context";
import { ArtifactHistorySection } from "../../app/(app)/evidence/[id]/components/ArtifactHistorySection";

vi.mock("../../components/governance/GovernedExportAction", () => ({
  GovernedExportAction: ({ renderAction, onAction }: { renderAction: (props: { disabled: boolean; onClick: () => void }) => React.ReactNode; onAction: () => void }) => renderAction({ disabled: false, onClick: onAction }),
}));
afterEach(() => cleanup());
const kinds: OutputKind[] = ["report", "verificationPackage"];
const actions: OutputAction[] = ["GENERATE", "RETRY", "RECOVER", "REGENERATE", "NONE"];
const operations: Array<OutputOperation | null> = [null, "FULL_GENERATION", "PACKAGE_RECOVERY", "RETRY_REQUEST", "NEW_VERSION"];

describe("German output labels preserve operation and download contracts", () => {
  it("preserves the existing English download constants and fallbacks", () => {
    expect(artifactDownloadLabel("report")).toBe(DOWNLOAD_REPORT_LABEL);
    expect(artifactDownloadLabel("verificationPackage", "en")).toBe(DOWNLOAD_PACKAGE_LABEL);
    expect(artifactDownloadLabel("report", "ar")).toBe(DOWNLOAD_REPORT_LABEL);
    expect(artifactDownloadLabel("report", "de")).toBe("Bericht als PDF herunterladen");
    expect(artifactDownloadLabel("verificationPackage", "de")).toBe("Verifizierungspaket als ZIP herunterladen");
  });

  for (const kind of kinds) for (const action of actions) for (const variant of ["full", "compact"] as const) for (const operation of operations) {
    it(`${kind}/${action}/${variant}/${operation}: changes only the label and preserves empty NONE`, () => {
      const en = outputActionLabel(kind, action, variant, operation);
      expect(outputActionLabel(kind, action, variant, operation, "en")).toBe(en);
      expect(outputActionLabel(kind, action, variant, operation, "ar")).toBe(en);
      const de = outputActionLabel(kind, action, variant, operation, "de");
      if (action === "NONE") expect(de).toBe("");
      else { expect(de.trim().length).toBeGreaterThan(0); expect(de).not.toBe(en); }
    });
  }

  it("does not name package-only recovery as report generation", () => {
    expect(outputActionLabel("verificationPackage", "RECOVER", "full", "PACKAGE_RECOVERY", "de")).toBe("Verifizierungspaket erneut erstellen");
    expect(outputActionLabel("report", "RECOVER", "full", "NEW_VERSION", "de")).toBe("Neue verifizierte Version ausstellen");
    expect(outputActionLabel("report", "REGENERATE", "full", null, "de")).toBe("Aktualisierten Bericht erstellen");
  });

  it("preserves English metadata and keeps downloads blocked by the original verdict", () => {
    const download = vi.fn();
    const item = { id: "old-report", version: 2, generatedAtUtc: "2026-12-10T12:00:00Z", sizeBytes: "123", immutableRecorded: false, latest: false };
    render(<ArtifactHistorySection history={{ reports: [item], verificationPackages: [] }}
      onDownloadReport={download} onDownloadVerificationPackage={download}
      onDownloadReportVersion={download} onDownloadVerificationPackageVersion={download}
      formatDateTime={v => String(v ?? "?")} formatBytes={v => String(v ?? "?")}
      reportDownloadable={false} packageDownloadable={false} reportDisabledReason="Gate reason" packageDisabledReason="Gate reason"
      versionDownloadBlock={{ report: "Gate reason", package: "Gate reason" }} />);
    expect(screen.getByRole("heading", { name: "Artifacts & Versions" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Download Report PDF" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Download v2" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Download v2" }));
    expect(download).not.toHaveBeenCalled();
    expect(screen.queryByText("Latest")).toBeNull();
    expect(screen.queryByText("Immutable recorded")).toBeNull();
  });

  it("renders real artifact history in German and sends the exact retained version to the existing callback", () => {
    const report = vi.fn(), pkg = vi.fn(), reportVersion = vi.fn(), packageVersion = vi.fn();
    const item = { id: "report-id", version: 3, generatedAtUtc: "2026-12-10T12:00:00Z", sizeBytes: "123", immutableRecorded: true, latest: true };
    render(<LocaleContext.Provider value={{ locale: "de", mode: "manual", isRTL: false, setLocale: () => undefined, setLocaleMode: () => undefined, t: key => dict.de[key] }}>
      <ArtifactHistorySection history={{ reports: [item], verificationPackages: [{ ...item, id: "package-id", packageType: "full", certifiesReportVersion: 3, sealed: true }] }}
        onDownloadReport={report} onDownloadVerificationPackage={pkg}
        onDownloadReportVersion={reportVersion} onDownloadVerificationPackageVersion={packageVersion}
        formatDateTime={v => String(v ?? "?")} formatBytes={v => String(v ?? "?")}
        reportDownloadable packageDownloadable reportDisabledReason={null} packageDisabledReason={null} />
    </LocaleContext.Provider>);
    expect(screen.getByRole("heading", { name: "Artefakte & Versionen" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Bericht als PDF herunterladen" }));
    fireEvent.click(screen.getByRole("button", { name: "Verifizierungspaket als ZIP herunterladen" }));
    const versions = screen.getAllByRole("button", { name: "Version herunterladen: v3" });
    fireEvent.click(versions[0]); fireEvent.click(versions[1]);
    expect(report).toHaveBeenCalledOnce(); expect(pkg).toHaveBeenCalledOnce();
    expect(reportVersion).toHaveBeenCalledExactlyOnceWith(3);
    expect(packageVersion).toHaveBeenCalledExactlyOnceWith(3);
    expect(screen.getByText("Bestätigt Bericht v3 · versiegelt")).toBeTruthy();
    expect(screen.getAllByText("Aktuellste Version").length).toBe(2);
    expect(screen.getAllByText("Unveränderliche Speicherung verzeichnet").length).toBe(2);
  });
});
