import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, cleanup, fireEvent, waitFor } from "@testing-library/react";

// ---------------------------------------------------------------------------
// Seams
// ---------------------------------------------------------------------------

let timelineReply: (path: string) => Promise<unknown> = async () => ({ items: [], nextCursor: null });
const requests: string[] = [];

vi.mock("../../lib/api", () => {
  class ApiError extends Error {
    statusCode: number;
    code: string;
    constructor(statusCode: number, code: string) {
      super(code);
      this.statusCode = statusCode;
      this.code = code;
    }
  }
  return {
    apiFetch: async (path: string) => {
      if (path.startsWith("/v1/admin/timeline")) { requests.push(path); return timelineReply(path); }
      return {};
    },
    readApiToken: () => null,
    apiBaseUrl: () => "https://api.test.invalid",
    ApiError,
  };
});

vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams("source=sign_in"),
  usePathname: () => "/admin/timeline",
  useParams: () => ({}),
}));

import { PlatformContextProvider } from "../../lib/platform-context";
import {
  AUTHORITY_SCHEMA_VERSION,
  CAPABILITY_SCHEMA_VERSION,
  NAVIGATION_SCHEMA_VERSION,
} from "../../lib/platform-context/types";
import { ToastProvider } from "../../components/ui";
import AdminTimelinePage from "../../app/(app)/admin/timeline/page";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const WS = "11111111-1111-4111-8111-111111111111";
const ME = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";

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
    activeContext: {
      workspaceId: WS,
      kind: "ORGANIZATION",
      organizationId: null,
      displayName: "Platform",
    },
  },
  account: { userId: ME, accountPlan: "PRO", accountStatus: "active" },
  flags: { isEnterpriseWorkspace: false },
  platform: { isPlatformAdmin: true },
};

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount() {
  cleanup();
  const utils = render(
    <PlatformContextProvider testEnvelope={envelope as never}>
      <ToastProvider>
        <AdminTimelinePage />
      </ToastProvider>
    </PlatformContextProvider>,
  );
  await settle();
  return utils;
}


const event = (n: number) => ({
  id: `session-${n}`, at: new Date(Date.UTC(2026, 11, 9, 12, 0, 60 - n)).toISOString(),
  source: "sign_in", actor: `person-${n}`, actorType: "HUMAN", actorDisplay: `person${n}@example.test`,
  outcome: "success", eventType: "interactive_sign_in", severity: "low", organizationId: null,
  targetLabel: null, href: null,
});
const page = (start: number, end: number, nextCursor: string | null) => ({
  items: Array.from({ length: end - start }, (_, i) => event(start + i)), nextCursor,
});

describe("admin Sign-ins — load older events", () => {
  beforeEach(() => { requests.length = 0; timelineReply = async () => page(0, 0, null); });

  it("appends every page in newest-first order and stops at the real tail", async () => {
    timelineReply = async path => {
      const params = new URLSearchParams(path.split("?")[1]);
      expect(params.get("source")).toBe("sign_in");
      expect(params.get("limit")).toBe("25");
      return params.get("cursor") === "page-2" ? page(25, 50, "page-3") :
        params.get("cursor") === "page-3" ? page(50, 51, null) : page(0, 25, "page-2");
    };
    await mount();
    await screen.findByText("person0@example.test");
    fireEvent.click(screen.getByTestId("admin-timeline-load-more"));
    await screen.findByText("person49@example.test");
    expect(screen.getByText("person0@example.test")).toBeTruthy();
    fireEvent.click(screen.getByTestId("admin-timeline-load-more"));
    await screen.findByText("person50@example.test");
    expect(screen.queryByTestId("admin-timeline-load-more")).toBeNull();
    const people = Array.from({ length: 51 }, (_, n) => screen.getByText(`person${n}@example.test`));
    for (let n = 1; n < people.length; n++) {
      expect(people[n - 1].compareDocumentPosition(people[n]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("keeps existing rows and the cursor when loading more fails, then allows retry", async () => {
    let fail = true;
    timelineReply = async path => {
      if (!path.includes("cursor=")) return page(0, 25, "page-2");
      if (fail) throw new TypeError("Network unavailable");
      return page(25, 26, null);
    };
    await mount();
    fireEvent.click(screen.getByTestId("admin-timeline-load-more"));
    await waitFor(() => expect((screen.getByTestId("admin-timeline-load-more") as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText("person0@example.test")).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByTestId("admin-timeline-load-more"));
    await screen.findByText("person25@example.test");
  });

  it("does not append a stale page after filters change", async () => {
    let release!: (value: unknown) => void;
    timelineReply = async path => {
      const params = new URLSearchParams(path.split("?")[1]);
      if (params.get("severity") === "high") return page(0, 0, null);
      if (params.has("cursor")) return new Promise(resolve => { release = resolve; });
      return page(0, 25, "page-2");
    };
    await mount();
    fireEvent.click(screen.getByTestId("admin-timeline-load-more"));
    fireEvent.click(screen.getByLabelText("Severity"));
    fireEvent.click(screen.getByRole("option", { name: /^High$/ }));
    await waitFor(() => expect(screen.queryByText("person0@example.test")).toBeNull());
    await act(async () => { release(page(25, 26, null)); });
    expect(screen.queryByText("person25@example.test")).toBeNull();
  });

  it("ignores overlapping source IDs when appending", async () => {
    timelineReply = async path => path.includes("cursor=") ?
      { items: [event(24), event(25)], nextCursor: null } : page(0, 25, "page-2");
    await mount();
    fireEvent.click(screen.getByTestId("admin-timeline-load-more"));
    await screen.findByText("person25@example.test");
    expect(screen.getAllByText("person24@example.test")).toHaveLength(1);
  });
});
