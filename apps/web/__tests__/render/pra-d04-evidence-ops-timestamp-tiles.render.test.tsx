/**
 * PRA-D-04 (post-release audit, 2026-12-06) — the Evidence-ops timestamp
 * tiles, over the REAL apiFetch (fetch mocked).
 *
 * Production: 35 open "Trusted timestamp missing" incidents beside a tile
 * "Timestamp not obtained 31" whose note said "These are the records behind
 * 'Trusted timestamp missing' incidents". 31 were records with no token (an
 * empty string); 4 had a real kept token never validated. Each incident class
 * now names one population, and each tile says which one it is.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

import AdminEvidenceOpsPage from "../../app/(app)/admin/evidence-ops/page";

const SNAPSHOT = {
  generatedAtUtc: "2026-12-06T06:00:00.000Z",
  windowHours: 24,
  uploads: { inProgress: 0, stalled: 0, failed: 0 },
  evidence: { created: 10, createdInWindow: 1, signed: 5, withoutReport: 0, hashMismatch: 0 },
  reports: { failedGeneration: 0, queued: 0 },
  packages: { verificationBacklog: 0, failed: null, queued: 0 },
  preservation: {
    tsaFailures: 0,
    otsAnchoringFailures: 0,
    timestamps: { absent: 31, pending: 2, validationFailed: 0, notChecked: 145, keptNotValidated: 4 },
  },
  incidents: { openReport: 0, openPackage: 0, openStorage: 0, openUpload: 0 },
};

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input).replace(/^https?:\/\/[^/]+/, "");
      if (path.startsWith("/v1/admin/evidence-health")) {
        return new Response(JSON.stringify({ snapshot: SNAPSHOT, cohorts: null }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function tile(label: string): HTMLElement {
  const grid = screen.getByTestId("admin-evidence-timestamp-states");
  const node = Array.from(grid.children).find((c) => c.textContent?.includes(label));
  if (!node) throw new Error(`no tile "${label}"`);
  return node as HTMLElement;
}

describe("PRA-D-04 — one incident class, one tile", () => {
  it("'Timestamp not obtained' claims only the 'Trusted timestamp missing' incidents, and no longer says they are all of them", async () => {
    render(<AdminEvidenceOpsPage />);
    await waitFor(() => expect(screen.getByTestId("admin-evidence-timestamp-states")).toBeTruthy());
    const absent = tile("Timestamp not obtained");
    expect(absent.textContent).toContain("31");
    expect(absent.textContent).toContain("no token was kept (none, or an empty one)");
    expect(absent.textContent).toContain("Each open “Trusted timestamp missing” incident names one of these records");
    expect(absent.textContent).not.toContain("These are the records behind “Trusted timestamp missing” incidents");
  });

  it("the kept-but-unvalidated records have their own tile, tied to their own incident title", async () => {
    render(<AdminEvidenceOpsPage />);
    await waitFor(() => expect(screen.getByTestId("admin-evidence-timestamp-states")).toBeTruthy());
    const kept = tile("Timestamp kept, not validated");
    expect(kept.textContent).toContain("4");
    expect(kept.textContent).toContain("These are the records behind “Timestamp kept, not validated” incidents");
    // The validation-failure tile names its own incident title.
    expect(tile("TSA validation failures").textContent).toContain("“Trusted timestamp validation failed” incidents");
    // The broad not-validated figure says what it includes and what raises nothing.
    expect(tile("Timestamp not validated").textContent).toContain("which raise no incident");
  });

  it("an API older than the new field shows the kept tile as not measured, never as 0", async () => {
    const { keptNotValidated: _drop, ...older } = SNAPSHOT.preservation.timestamps;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ snapshot: { ...SNAPSHOT, preservation: { ...SNAPSHOT.preservation, timestamps: older } }, cohorts: null }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    render(<AdminEvidenceOpsPage />);
    await waitFor(() => expect(screen.getByTestId("admin-evidence-timestamp-states")).toBeTruthy());
    const kept = tile("Timestamp kept, not validated");
    expect(kept.textContent).not.toMatch(/(^|\D)0(\D|$)/);
  });
});
