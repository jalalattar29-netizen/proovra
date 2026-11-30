/**
 * Team remediation stage F — T-134 (audit PRD-08 / O-06): the coding-schema
 * page offers only valid actions. The REAL apiFetch over a stubbed `fetch`.
 *
 * Production showed "Seed 6 default schemas" while the six defaults were
 * listed, and "Archive" next to "This schema is already archived."
 */
import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CODING_SCHEMA_DEFAULT_SLUGS } from "@proovra/shared";

vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));
vi.mock("../../lib/platform-context", () => ({ useActiveSpaceId: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }));
vi.mock("../../components/ui/ConfirmActionModal", () => ({ useConfirmAction: () => ({ confirm: async () => true }) }));
vi.mock("../../components/navigation/PageRouteGate", () => ({
  PageRouteGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { CodingSchemasSection as CodingSchemasPage } from "../../app/(app)/review/schemas/_section";

let schemas: Array<Record<string, unknown>>;
let seedPosts: number;
let seedBodies: unknown[];

function schema(slug: string, status = "PUBLISHED", i = 0) {
  return { id: `00000000-0000-4000-8000-00000000000${i}`, slug, label: `Schema ${slug}`, category: "GENERAL", version: 1, status, description: null, fields: [] };
}

beforeEach(() => {
  seedPosts = 0;
  seedBodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace(/^https?:\/\/[^/]+/, "");
      let body: unknown = {};
      if (path.startsWith("/v1/reviewer/workspace")) body = { workspace: { capabilities: ["review.schema.author"] } };
      else if (path.startsWith("/v1/coding/schemas/seed") || (init?.method === "POST" && path.includes("seed"))) {
        seedPosts += 1;
        seedBodies.push(init?.body ? JSON.parse(String(init.body)) : null);
        body = { created: 0, updated: 6, existing: 6, failed: 0 };
      } else if (path.startsWith("/v1/coding/schemas")) body = { schemas };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const flush = async () => {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};
const seedButton = () => document.querySelector("[data-coding-seed-defaults]") as HTMLButtonElement;

describe("T-134 and the closure follow-up — coding template actions", () => {
  // Case 2: every default installed and published → nothing to install.
  it("published defaults: Install is disabled with the reason, and published rows offer Archive", async () => {
    schemas = CODING_SCHEMA_DEFAULT_SLUGS.map((slug, i) => schema(slug, "PUBLISHED", i));
    render(<CodingSchemasPage />);
    await flush();
    expect(seedButton().textContent).toBe("Install default templates");
    expect(seedButton().disabled).toBe(true);
    expect(seedButton().getAttribute("data-disabled-reason")).toBe("Every default template is installed.");
    expect(document.querySelector("[data-coding-schema-install-again]")).toBeNull();
    expect(document.querySelector(`[data-coding-schema-archive="${schemas[0]!.id as string}"]`)).not.toBeNull();
  });

  // Case 4: a mixture. T-134 holds for the bulk button; the archived one is installed again only from its row.
  it("archived and published mixed: the bulk button stays off and says where to go; the archived default offers Install again, which posts only its slug", async () => {
    schemas = CODING_SCHEMA_DEFAULT_SLUGS.map((slug, i) => schema(slug, i < 2 ? "ARCHIVED" : "PUBLISHED", i));
    render(<CodingSchemasPage />);
    await flush();
    expect(seedButton().disabled).toBe(true);
    expect(seedButton().getAttribute("data-disabled-reason")).toBe(
      "Every default template is installed. To use an archived one again, choose Install again on its row.",
    );
    await act(async () => {
      seedButton().click();
    });
    expect(seedPosts).toBe(0);
    const slug = CODING_SCHEMA_DEFAULT_SLUGS[0]!;
    const again = document.querySelector(`[data-coding-schema-install-again="${slug}"]`) as HTMLButtonElement;
    expect(again.textContent).toBe("Install again");
    expect(document.querySelector(`[data-coding-schema-archive="${schemas[0]!.id as string}"]`)).toBeNull();
    await act(async () => {
      again.click();
    });
    await flush();
    expect(seedPosts).toBe(1);
    expect(seedBodies[0]).toEqual({ slugs: [slug] });
  });

  it("an archived default whose template is published again offers no second Install again", async () => {
    schemas = [schema(CODING_SCHEMA_DEFAULT_SLUGS[0]!, "ARCHIVED", 0), { ...schema(CODING_SCHEMA_DEFAULT_SLUGS[0]!, "PUBLISHED", 1), version: 2 }];
    render(<CodingSchemasPage />);
    await flush();
    expect(document.querySelector("[data-coding-schema-install-again]")).toBeNull();
    expect(document.querySelector(`[data-coding-schema-archived="${schemas[0]!.id as string}"]`)).not.toBeNull();
  });

  // Case 3: all archived (production, 2026-11-30): the bulk button installs a new published version of each.
  it("every default archived and nothing published: Install default templates is enabled, says what it will do, and posts the whole catalog", async () => {
    schemas = CODING_SCHEMA_DEFAULT_SLUGS.map((slug, i) => schema(slug, "ARCHIVED", i));
    render(<CodingSchemasPage />);
    await flush();
    expect(seedButton().disabled).toBe(false);
    expect(seedButton().textContent).toBe("Install default templates");
    expect(document.querySelector("[data-coding-seed-plan]")!.textContent).toBe(
      "Nothing here is published. Installing creates a new published version of the 6 archived templates. Archived versions, and reviews coded with them, stay as they are.",
    );
    await act(async () => {
      seedButton().click();
    });
    await flush();
    expect(seedPosts).toBe(1);
    expect(seedBodies[0]).toEqual({});
  });

  // Case 1: no schemas at all.
  it("no schemas: Install default templates installs all six", async () => {
    schemas = [];
    render(<CodingSchemasPage />);
    await flush();
    expect(seedButton().disabled).toBe(false);
    expect(document.querySelector("[data-coding-seed-plan]")!.textContent).toBe(
      "Installs the 6 default templates, published and ready to choose on a review.",
    );
  });

  it("some defaults missing (control): the plan says how many it will add", async () => {
    schemas = CODING_SCHEMA_DEFAULT_SLUGS.slice(0, 4).map((slug, i) => schema(slug, "PUBLISHED", i));
    render(<CodingSchemasPage />);
    await flush();
    expect(seedButton().disabled).toBe(false);
    expect(document.querySelector("[data-coding-seed-plan]")!.textContent).toBe("Installs the 2 default templates not yet in this workspace.");
  });
});
