/**
 * OA-15 / OA-42 — the Admin activity page.
 *
 *   OA-15  The export button read a text/csv response as JSON (an empty file),
 *          asked for one page of 100 and announced "exported". It now reads the
 *          text, follows the server's continuation cursor to the end, joins the
 *          parts under one header row, and says how many rows the file holds —
 *          or that rows were left out.
 *   OA-42  The list opens on platform administrative events; every other
 *          source is an explicit choice, sent to the list and to the export.
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FetchOpts = { rawText?: boolean; onResponseHeaders?: (h: Headers, status: number) => void } | undefined;
let requestLog: Array<{ path: string; rawText: boolean }> = [];
let exportParts: Array<{ body: string; rows?: string; truncated?: boolean; next?: string }> = [];
let hiddenReads: number | null = 0;
let urlQuery = "";
let replaced: string[] = [];

vi.mock("../../lib/api", () => ({
  apiFetch: async (path: string, _init?: unknown, opts?: FetchOpts) => {
    requestLog.push({ path, rawText: opts?.rawText === true });
    if (path.startsWith("/v1/admin/audit-log/verify")) return { valid: true, partial: true, verifiedCount: 10 };
    if (path.startsWith("/v1/admin/audit-log/export")) {
      const part = exportParts.shift() ?? { body: "createdAt,id" };
      const headers = new Headers();
      if (part.rows !== undefined) headers.set("x-proovra-export-rows", part.rows);
      headers.set("x-proovra-export-truncated", part.truncated ? "true" : "false");
      headers.set("x-proovra-export-next-cursor", part.next ?? "");
      opts?.onResponseHeaders?.(headers, 200);
      // The real apiFetch returns the text only when asked for it, and null
      // for a non-JSON body otherwise — which is how the file came out empty.
      return opts?.rawText ? part.body : null;
    }
    if (path.startsWith("/v1/admin/audit-log")) {
      const q = new URLSearchParams(path.split("?")[1] ?? "");
      return { items: [], nextCursor: null, hasMore: false, hiddenReadCount: q.get("activity") === "changes" ? hiddenReads : null };
    }
    return {};
  },
  readApiToken: () => null,
  apiBaseUrl: () => "https://api.test.invalid",
  ApiError: class ApiError extends Error {},
}));
vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: (to: string) => void replaced.push(to), back: () => {} }),
  useSearchParams: () => new URLSearchParams(urlQuery),
  usePathname: () => "/admin/audit",
  useParams: () => ({}),
}));

import { PlatformContextProvider } from "../../lib/platform-context";
import {
  AUTHORITY_SCHEMA_VERSION,
  CAPABILITY_SCHEMA_VERSION,
  NAVIGATION_SCHEMA_VERSION,
} from "../../lib/platform-context/types";
import { ToastProvider } from "../../components/ui";
import AdminAuditPage from "../../app/(app)/admin/audit/page";
import {
  adminAuditExportSummary,
  downloadAdminAuditExport,
  readAdminAuditExportHeaders,
} from "../../lib/admin/audit-export";

const WS = "11111111-1111-4111-8111-111111111111";
const envelope = {
  authoritySchemaVersion: AUTHORITY_SCHEMA_VERSION,
  capabilitySchemaVersion: CAPABILITY_SCHEMA_VERSION,
  navigationSchemaVersion: NAVIGATION_SCHEMA_VERSION,
  capabilities: {},
  diagnostics: { requestId: "test" },
  workspace: { id: WS, name: "Platform", status: "active", scope: "TEAM" },
  activeSpace: { type: "TEAM", id: WS, displayName: "Platform", roleLabel: "Admin" },
  contextOptions: {
    personalSpace: null,
    ownedWorkspaces: [],
    organizations: [],
    activeContext: { workspaceId: WS, kind: "ORGANIZATION", organizationId: null, displayName: "Platform" },
  },
  account: { userId: "me", accountPlan: "PRO", accountStatus: "active" },
  flags: { isEnterpriseWorkspace: false },
  platform: { isPlatformAdmin: true },
};

let saved: Blob[] = [];
beforeEach(() => {
  requestLog = [];
  exportParts = [];
  hiddenReads = 0;
  urlQuery = "";
  replaced = [];
  saved = [];
  (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b: Blob) => {
    saved.push(b);
    return "blob:test";
  };
  (URL as unknown as { revokeObjectURL: (u: string) => void }).revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function settle() {
  for (let i = 0; i < 12; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}
async function mountPage() {
  render(
    <PlatformContextProvider testEnvelope={envelope as never}>
      <ToastProvider>
        <AdminAuditPage />
      </ToastProvider>
    </PlatformContextProvider>,
  );
  await settle();
}
const listRequests = () =>
  requestLog.filter((r) => r.path.startsWith("/v1/admin/audit-log?")).map((r) => new URLSearchParams(r.path.split("?")[1]));
const exportRequests = () =>
  requestLog.filter((r) => r.path.startsWith("/v1/admin/audit-log/export")).map((r) => ({
    rawText: r.rawText,
    query: new URLSearchParams(r.path.split("?")[1] ?? ""),
  }));
const blobText = (b: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(b);
  });

describe("OA-15 — the export walk, without the page", () => {
  it("reads what a part says about itself, and treats an unreadable count as unknown", () => {
    const h = new Headers({
      "x-proovra-export-rows": "50000",
      "x-proovra-export-truncated": "true",
      "x-proovra-export-next-cursor": "row-9",
    });
    expect(readAdminAuditExportHeaders(h)).toEqual({ rows: 50000, truncated: true, nextCursor: "row-9" });
    expect(readAdminAuditExportHeaders(new Headers())).toEqual({ rows: null, truncated: false, nextCursor: null });
  });

  it("follows the cursor to the end and keeps one header row", async () => {
    const cursors: Array<string | null> = [];
    const parts = [
      { body: "h1,h2\r\na,1\r\nb,2", rows: 2, truncated: true, nextCursor: "b" },
      { body: "h1,h2\r\nc,3", rows: 1, truncated: false, nextCursor: null },
    ];
    const out = await downloadAdminAuditExport(async (cursor) => {
      cursors.push(cursor);
      return parts.shift()!;
    });
    expect(cursors).toEqual([null, "b"]);
    expect(out).toEqual({ csv: "h1,h2\r\na,1\r\nb,2\r\nc,3", rows: 3, complete: true, parts: 2 });
    expect(adminAuditExportSummary(out)).toEqual({
      tone: "success",
      message: "Audit log exported: 3 rows matching these filters.",
    });
  });

  it("stops at the part limit and says the file is partial; an empty result says so too", async () => {
    let n = 0;
    const out = await downloadAdminAuditExport(async () => {
      n += 1;
      return { body: `h\r\nr${n}`, rows: 1, truncated: true, nextCursor: `r${n}` };
    }, 3);
    expect(out.parts).toBe(3);
    expect(out.complete).toBe(false);
    expect(out.csv).toBe("h\r\nr1\r\nr2\r\nr3");
    expect(adminAuditExportSummary(out).message).toMatch(/^Partial export: the file holds the newest 3 rows/);
    expect(adminAuditExportSummary({ csv: "h", rows: 0, complete: true, parts: 1 }).message).toMatch(/No audit rows match/);
    // Truncated with no cursor to continue from is partial, never "complete".
    const stuck = await downloadAdminAuditExport(async () => ({ body: "h\r\nr", rows: 1, truncated: true, nextCursor: null }));
    expect(stuck.complete).toBe(false);
  });
});

describe("OA-42 — Admin activity opens on platform administrative events", () => {
  it("the first list read asks for scope=platform_admin; choosing All event sources asks for scope=all", async () => {
    await mountPage();
    expect(listRequests()[0]!.get("scope")).toBe("platform_admin");
    expect(document.body.textContent).toMatch(/Platform administrative events/);

    // The canonical listbox (no native select): open it, choose the option.
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Events"));
    });
    await settle();
    await act(async () => {
      fireEvent.click(document.querySelector('[role="option"][data-value="all"]') as HTMLElement);
    });
    await settle();
    const requests = listRequests();
    expect(requests[requests.length - 1]!.get("scope")).toBe("all");
    expect(document.body.textContent).toMatch(/Every event source/);
  });
});

describe("OA-42 — changes and decisions first; views and searches on request", () => {
  it("opens without the reads, says how many are hidden, and the control brings them back in the list, the export and the URL", async () => {
    hiddenReads = 1250;
    await mountPage();
    expect(listRequests()[0]!.get("activity")).toBe("changes");
    const control = screen.getByRole("checkbox", { name: "Include views and searches" }) as HTMLInputElement;
    expect(control.checked).toBe(false);
    expect(control.tabIndex).toBe(0); // reachable with the keyboard
    expect(screen.getByTestId("admin-audit-hidden-reads").textContent).toBe(
      "Showing changes and decisions. 1,250 view/search records hidden.",
    );
    expect(replaced).toEqual([]); // the defaults leave the address alone

    exportParts = [{ body: "createdAt,id\r\n2026-12-05,a", rows: "1" }];
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    });
    await settle();
    expect(exportRequests()[0]!.query.get("activity")).toBe("changes");
    expect(exportRequests()[0]!.query.get("scope")).toBe("platform_admin");

    await act(async () => {
      fireEvent.click(control);
    });
    await settle();
    expect(control.checked).toBe(true);
    expect(listRequests().at(-1)!.get("activity")).toBe("all");
    // Independent of the event-source choice, which did not move.
    expect(listRequests().at(-1)!.get("scope")).toBe("platform_admin");
    expect(screen.getByTestId("admin-audit-hidden-reads").textContent).toBe("Showing changes, decisions, views and searches.");
    expect(replaced.at(-1)).toBe("/admin/audit?views=1");

    exportParts = [{ body: "createdAt,id\r\n2026-12-05,a", rows: "1" }];
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    });
    await settle();
    expect(exportRequests().at(-1)!.query.get("activity")).toBe("all");
  });

  it("one hidden record is singular; none is said plainly", async () => {
    hiddenReads = 1;
    await mountPage();
    expect(screen.getByTestId("admin-audit-hidden-reads").textContent).toBe(
      "Showing changes and decisions. 1 view/search record hidden.",
    );
    cleanup();
    hiddenReads = 0;
    await mountPage();
    expect(screen.getByTestId("admin-audit-hidden-reads").textContent).toBe(
      "Showing changes and decisions. No view or search records match these filters.",
    );
  });

  it("the address restores the choices: views, all event sources and an action family", async () => {
    urlQuery = "views=1&events=all&family=identity.support_access.";
    await mountPage();
    const first = listRequests()[0]!;
    expect(first.get("activity")).toBe("all");
    expect(first.get("scope")).toBe("all");
    expect(first.get("actionPrefix")).toBe("identity.support_access.");
    expect((screen.getByRole("checkbox", { name: "Include views and searches" }) as HTMLInputElement).checked).toBe(true);
  });

  it("an action family is sent to the list and to the export; a family the page does not know is ignored", async () => {
    urlQuery = "family=evidence.";
    await mountPage();
    expect(listRequests()[0]!.get("actionPrefix")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Action"));
    });
    await settle();
    await act(async () => {
      fireEvent.click(document.querySelector('[role="option"][data-value="admin."]') as HTMLElement);
    });
    await settle();
    expect(listRequests().at(-1)!.get("actionPrefix")).toBe("admin.");
    expect(listRequests().at(-1)!.get("activity")).toBe("changes");
    exportParts = [{ body: "createdAt,id", rows: "0" }];
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    });
    await settle();
    expect(exportRequests().at(-1)!.query.get("actionPrefix")).toBe("admin.");
  });
});

describe("OA-15 — the Export CSV button", () => {
  it("reads the response as text, follows every part with the same filters, saves one file and says how many rows it holds", async () => {
    await mountPage();
    exportParts = [
      { body: "createdAt,id\r\n2026-12-05,a\r\n2026-12-04,b", rows: "2", truncated: true, next: "b" },
      { body: "createdAt,id\r\n2026-12-03,c", rows: "1", truncated: false },
    ];
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    });
    await settle();
    const requests = exportRequests();
    expect(requests).toHaveLength(2);
    expect(requests.every((r) => r.rawText)).toBe(true);
    expect(requests[0]!.query.get("scope")).toBe("platform_admin");
    expect(requests[0]!.query.get("cursor")).toBeNull();
    expect(requests[1]!.query.get("scope")).toBe("platform_admin");
    expect(requests[1]!.query.get("cursor")).toBe("b");
    expect(saved).toHaveLength(1);
    expect(await blobText(saved[0]!)).toBe("createdAt,id\r\n2026-12-05,a\r\n2026-12-04,b\r\n2026-12-03,c");
    expect(document.body.textContent).toMatch(/Audit log exported: 3 rows matching these filters\./);
  });

  it("says so when the file is partial instead of announcing a complete export", async () => {
    await mountPage();
    exportParts = Array.from({ length: 12 }, (_, i) => ({
      body: `createdAt,id\r\n2026-12-05,r${i}`,
      rows: "1",
      truncated: true,
      next: `r${i}`,
    }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    });
    await settle();
    expect(exportRequests()).toHaveLength(10);
    expect(document.body.textContent).toMatch(/Partial export: the file holds the newest 10 rows/);
    expect(document.body.textContent).not.toMatch(/Audit log exported:/);
  });
});
