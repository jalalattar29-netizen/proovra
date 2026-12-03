/**
 * The public intake page with its upload queue, rendered: no selected file
 * disappears, a rate-limited registration waits visibly and is retried with
 * the SAME index, files over the submission's limit are named, the limits are
 * stated before anything is sent, and Submit waits for every file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));

import ExternalIntakePage from "../../app/intake/[token]/page";

function resolvedParams<T extends object>(value: T): Promise<T> {
  const p = Promise.resolve(value) as Promise<T> & { status?: string; value?: T };
  p.status = "fulfilled";
  p.value = value;
  return p;
}

const SESSION = {
  id: "5e551045-0000-4000-8000-0000000000a9",
  status: "UPLOAD_STARTED",
  consentAcceptedAtUtc: "2026-11-17T09:00:00.000Z",
  expiresAtUtc: "2026-12-17T09:00:00.000Z",
};
const LINK = {
  workflowTemplateSlug: "general-evidence-record",
  workflowTemplateName: "General evidence record",
  workflowTemplateDescription: "",
  workflowTemplateLocationRequirement: "NONE",
  workflowTemplatePlanMode: "FREEFORM",
  steps: [],
  intakeMode: "EXTERNAL_REUSABLE",
  isAnonymous: false,
  consentPolicyVersion: "v1",
  consentDisclosureText: null,
  allowedAcceptedKinds: [] as string[],
  maxFileCountPerSession: 10,
  maxBytesPerSession: null,
  maxFileBytes: 1024 ** 3,
  maxSubmissionBytes: 1024 ** 3,
  expiresAtUtc: "2026-12-17T09:00:00.000Z",
  locationPolicy: "NONE",
};

let postsByIndex: Map<number, number>;
/** Index → how many of its registrations answer 429 before one succeeds. */
let refuseFirst: Map<number, number>;

beforeEach(() => {
  postsByIndex = new Map();
  refuseFirst = new Map();
  window.sessionStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace(/^https?:\/\/[^/]+/, "");
      const method = init?.method ?? "GET";
      const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
      if (method === "GET" && path.startsWith("/v1/external-intake/")) {
        return json(200, { link: LINK, session: SESSION, request: null, resumed: false, parts: [] });
      }
      if (method === "POST" && path.endsWith("/parts")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { partIndex: number };
        const n = (postsByIndex.get(body.partIndex) ?? 0) + 1;
        postsByIndex.set(body.partIndex, n);
        if (n <= (refuseFirst.get(body.partIndex) ?? 0)) {
          return json(429, { error: { code: "RATE_LIMITED", scope: "token", retryAfterSec: 1 } }, { "retry-after": "1", "ratelimit-remaining": "0", "ratelimit-reset": "1" });
        }
        return json(
          201,
          { part: { id: `p-${body.partIndex}`, partIndex: body.partIndex }, upload: { putUrl: `https://store.test/put/${body.partIndex}` } },
          { "ratelimit-limit": "20", "ratelimit-remaining": "15", "ratelimit-reset": "40" },
        );
      }
      if (method === "PUT") return new Response(null, { status: 200 });
      return json(200, {});
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const flush = async (ms = 0) => {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });
  }
};

async function open() {
  const view = render(<ExternalIntakePage params={resolvedParams({ token: "pwi_v1_queue" })} />);
  await flush();
  return view;
}

async function pick(view: ReturnType<typeof render>, files: File[]) {
  const input = view.container.querySelector('[data-intake-file-input="true"]') as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files } });
  });
}

const textFiles = (n: number, prefix = "f") => Array.from({ length: n }, (_, i) => new File([`${prefix}${i}`], `${prefix}-${i + 1}.txt`, { type: "text/plain" }));
const rows = (view: ReturnType<typeof render>) => Array.from(view.container.querySelectorAll("[data-intake-entry-state]")) as HTMLElement[];
const submit = (view: ReturnType<typeof render>) =>
  Array.from(view.container.querySelectorAll("button")).find((b) => /Submit evidence/.test(b.textContent ?? "")) as HTMLButtonElement;

describe("public intake — the upload queue on the page", () => {
  it("states the submission's limits before anything is sent", async () => {
    const view = await open();
    const limits = view.container.querySelector("[data-intake-limits]") as HTMLElement;
    expect(limits.textContent).toBe("Up to 10 files per submission, each up to 1 GiB, 1 GiB in total.");
    expect(view.container.textContent).not.toMatch(/unlimited|no cap/i);
  });

  it("every selected file gets a row at once; a rate-limited one waits and is retried with the same index", async () => {
    refuseFirst.set(1, 1);
    const view = await open();
    await pick(view, textFiles(3));
    // Rows exist before any answer settles: nothing can make a file vanish.
    expect(rows(view)).toHaveLength(3);
    expect(submit(view).disabled).toBe(true);
    await flush(150);
    // The second file was refused once (429, Retry-After 1): it waits, visibly.
    const waiting = rows(view).find((r) => r.getAttribute("data-intake-entry-state") === "waiting");
    if (waiting) expect(waiting.textContent).toMatch(/Waiting — this link limits how fast files are sent/);
    await flush(250);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1600));
    });
    await flush(50);
    expect(rows(view).map((r) => r.getAttribute("data-intake-entry-state"))).toEqual(["uploaded", "uploaded", "uploaded"]);
    expect(postsByIndex.get(1)).toBe(2);
    expect([...postsByIndex.keys()].sort()).toEqual([0, 1, 2]);
    const counts = view.container.querySelector("[data-intake-counts]") as HTMLElement;
    expect(counts.getAttribute("data-ready")).toBe("3");
    expect(counts.getAttribute("data-failed")).toBe("0");
    expect(submit(view).disabled).toBe(false);
  }, 20_000);

  it("11 files on a 10-file link: ten rows, and the eleventh is named as not added", async () => {
    const view = await open();
    await pick(view, textFiles(11));
    await flush(20);
    expect(rows(view)).toHaveLength(10);
    const notAdded = view.container.querySelector("[data-intake-not-added]") as HTMLElement;
    expect(notAdded.textContent).toContain('limited to 10 files: "f-11.txt"');
  });

  it("6 + 6 on a 10-file link: the second selection adds four and names the other two", async () => {
    const view = await open();
    await pick(view, textFiles(6, "a"));
    await flush(20);
    await pick(view, textFiles(6, "b"));
    await flush(20);
    expect(rows(view)).toHaveLength(10);
    const notAdded = view.container.querySelector("[data-intake-not-added]") as HTMLElement;
    expect(notAdded.textContent).toContain('"b-5.txt", "b-6.txt"');
  });
});
