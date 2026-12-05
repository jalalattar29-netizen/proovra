/**
 * PUBLIC VERIFY — summary rail, stored-file placement and the two actions
 * (2026-12-04), on the REAL page with a real converged answer.
 *
 * Characterization (failed before):
 *   - a "Stored file rechecked" card sat ABOVE the PROOVRA header, repeating
 *     what the Integrity details state;
 *   - a summary that says integrity and custody checks PASSED was drawn with
 *     the brown/amber rail, because the rail read the whole matrix's tone
 *     (amber whenever any optional signal is "Not checked");
 *   - the actions were hand-styled buttons (dark green primary), not the
 *     canonical Button;
 *   - a refused clipboard left no way to copy the link;
 *   - a manual anchoring check that was rate limited or failed replaced the
 *     whole page; a double activation could send two requests.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { verificationMatrixSummary, verificationMatrixTone } from "@proovra/shared";

import VerifyPage from "../../app/verify/[token]/page";
import { ToastProvider } from "../../components/ui";
import { apiFetch } from "../../lib/api";

type Json = Record<string, unknown>;
type Row = { key: string; status: string; [k: string]: unknown };
const base = JSON.parse(
  readFileSync(join(__dirname, "fixtures", "public-verify-verification-only.json"), "utf8"),
) as Json;
const REF = (base.recordFacts as { verificationReference: string }).verificationReference;

let answer: () => unknown = () => base;

vi.mock("next/navigation", () => ({
  useParams: () => ({ token: REF }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => `/verify/${REF}`,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../app/providers", () => ({
  useLocale: () => ({ locale: "en", setLocale: () => undefined, t: (k: string) => k }),
  useOptionalLocale: () => "en",
}));
vi.mock("../../lib/api", () => ({ apiFetch: vi.fn(async () => answer()) }));
vi.mock("../../lib/sentry", () => ({ captureException: vi.fn() }));

const flush = async (n = 5) => {
  for (let i = 0; i < n; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

async function mountPage() {
  const utils = render(
    <ToastProvider>
      <VerifyPage />
    </ToastProvider>,
  );
  await flush();
  return utils;
}

/** The fixture with its matrix rows set to the given statuses. */
function withRows(statuses: Record<string, string>, extra: (clone: Json) => void = () => undefined): Json {
  const clone = structuredClone(base) as Json & { verificationMatrix: { rows: Row[]; tone?: string; summary?: unknown } };
  clone.verificationMatrix.rows = clone.verificationMatrix.rows.map((r) =>
    statuses[r.key] ? { ...r, status: statuses[r.key]! } : r,
  );
  extra(clone);
  // Coherent with the rows, exactly as the server derives them.
  clone.verificationMatrix.summary = verificationMatrixSummary(clone.verificationMatrix.rows as never);
  clone.verificationMatrix.tone = verificationMatrixTone(clone.verificationMatrix.rows as never);
  return clone;
}

const card = () => screen.getByTestId("verify-matrix-summary-card");
const rail = () => card().style.borderLeft;

function openTab(name: RegExp) {
  const tab = screen.queryAllByRole("tab").find((t) => name.test(t.textContent ?? ""));
  expect(tab, `tab ${name}`).toBeTruthy();
  fireEvent.click(tab!);
}

beforeEach(() => {
  answer = () => base;
  vi.mocked(apiFetch).mockClear();
});

describe("the stored-file recheck lives in the Integrity details", () => {
  it("no stored-file card above the page header; the Integrity tab states it with its time", async () => {
    await mountPage();
    const header = screen.getByText("Evidence Verification");
    const stored = document.querySelector("[data-verify-stored-bytes]");
    // Not rendered before the header (the default tab is Record).
    expect(stored === null || Boolean(header.compareDocumentPosition(stored) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(document.body.textContent).not.toMatch(/^\s*Stored file rechecked/);
    openTab(/^integrity$/i);
    const panel = screen.getByRole("tabpanel");
    const row = panel.querySelector("[data-verify-stored-bytes]");
    expect(row?.getAttribute("data-verify-stored-bytes")).toBe("verified_current");
    expect(row?.textContent).toContain("Stored file rechecked");
    expect(row?.textContent).toContain("(its pinned version)");
    expect(row?.textContent).toContain("2026-10-18 14:18 UTC");
  });

  it("a stored file that does not match is stated in the Integrity tab and the summary reads failed", async () => {
    answer = () =>
      withRows({ file_integrity: "FAILED" }, (c) => {
        (c.basicVerification as Json).storedBytes = {
          ...((c.basicVerification as Json).storedBytes as Json),
          state: "failed",
          checkStatus: "MISMATCH",
          failureCode: "DIGEST_MISMATCH",
        };
      });
    await mountPage();
    expect(card().getAttribute("data-summary-tone")).toBe("danger");
    openTab(/^integrity$/i);
    const row = screen.getByRole("tabpanel").querySelector("[data-verify-stored-bytes]");
    expect(row?.getAttribute("data-verify-stored-bytes")).toBe("failed");
    expect(row?.textContent).toContain("Stored file does not match");
  });
});

describe("the summary rail follows the result the summary states", () => {
  it("integrity and custody verified with optional signals Not checked: success green, rows unchanged", async () => {
    answer = () => withRows({ file_integrity: "VERIFIED", custody_chain: "VERIFIED" });
    await mountPage();
    expect(screen.getByTestId("verify-matrix-summary").textContent).toContain(
      "Cryptographic integrity and PROOVRA custody checks passed",
    );
    expect(card().getAttribute("data-summary-tone")).toBe("success");
    expect(card().getAttribute("data-matrix-tone")).toBe("warning");
    // VERIFY_BRAND.success (#21755d)
    expect(rail()).toContain("rgb(33, 117, 93)");
    // An optional signal that was not checked still says so.
    expect(screen.getByTestId("verify-matrix-row-account_identity").getAttribute("data-status")).toBe("NOT_CHECKED");
    expect(screen.getByTestId("verify-matrix-limitation").textContent).toContain("legal admissibility");
    expect(card().textContent).toContain("Reviewer Action");
  });

  it("integrity not checked: the neutral warning rail, never green", async () => {
    answer = () => withRows({ file_integrity: "NOT_CHECKED", custody_chain: "VERIFIED" });
    await mountPage();
    expect(card().getAttribute("data-summary-tone")).toBe("warning");
    expect(rail()).toContain("rgb(138, 106, 47)");
  });

  it("any failed row: the failure rail", async () => {
    answer = () => withRows({ file_integrity: "VERIFIED", custody_chain: "VERIFIED", package_signature: "FAILED" });
    await mountPage();
    expect(card().getAttribute("data-summary-tone")).toBe("danger");
    expect(rail()).toContain("rgb(181, 71, 56)");
  });
});

describe("Copy Verification Link", () => {
  it("is the canonical primary button and copies the permanent /verify/<reference> address", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await mountPage();
    const copy = document.querySelector<HTMLButtonElement>("[data-verify-copy-link]")!;
    expect(copy.getAttribute("data-ui-button")).not.toBeNull();
    expect(copy.getAttribute("data-variant")).toBe("primary");
    expect(copy.style.background).not.toContain("#163f38");
    fireEvent.click(copy);
    await flush(2);
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/verify/${REF}`);
    expect(document.body.textContent).toContain("Verification link copied");
    expect(document.querySelector("[data-verify-copy-fallback]")).toBeNull();
  });

  it("a refused clipboard says so, shows no success and offers the link to copy by hand", async () => {
    const writeText = vi.fn(async () => {
      throw new DOMException("denied", "NotAllowedError");
    });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await mountPage();
    fireEvent.click(document.querySelector("[data-verify-copy-link]")!);
    await flush(2);
    expect(document.body.textContent).not.toContain("Verification link copied");
    expect(document.body.textContent).toContain("Could not copy");
    const fallback = document.querySelector<HTMLInputElement>("[data-verify-copy-fallback] input");
    expect(fallback?.value).toBe(`${window.location.origin}/verify/${REF}`);
  });
});

describe("Check Latest Anchoring Status", () => {
  const button = () => document.querySelector<HTMLButtonElement>("[data-verify-check-anchoring]")!;

  it("is the canonical secondary button; it re-reads the verify answer once and states the anchoring word it returned", async () => {
    await mountPage();
    expect(button().getAttribute("data-variant")).toBe("secondary");
    const calls = vi.mocked(apiFetch).mock.calls.length;
    let release!: () => void;
    answer = () =>
      new Promise((r) => {
        release = () => r(base);
      });
    fireEvent.click(button());
    fireEvent.click(button());
    await flush(1);
    expect(vi.mocked(apiFetch).mock.calls.length).toBe(calls + 1);
    expect(button().disabled).toBe(true);
    expect(button().getAttribute("aria-busy")).toBe("true");
    expect(button().textContent).toContain("Checking anchoring status");
    await act(async () => release());
    await flush(2);
    expect(button().disabled).toBe(false);
    // The toast states the word the returned anchoring row shows.
    const rowText = screen.getByTestId("verify-matrix-row-ots_anchoring").textContent ?? "";
    const toast = /Anchoring status checked: ([^.\n]+?)(?=Anchoring|$|\s{2})/.exec(document.body.textContent ?? "");
    expect(toast).not.toBeNull();
    expect(rowText).toContain(toast![1]!.trim().split(" ")[0]!);
    // The page used the same public endpoint and anonymous transport.
    const [path, , opts] = vi.mocked(apiFetch).mock.calls.at(-1)!;
    expect(String(path)).toBe(`/public/verify/${encodeURIComponent(REF)}`);
    expect(opts).toEqual({ anonymous: true });
  });

  it("a pending proof is never stated as anchored", async () => {
    await mountPage();
    answer = () =>
      withRows({ ots_anchoring: "NOT_CHECKED" }, (c) => {
        const rows = (c.verificationMatrix as { rows: Row[] }).rows;
        const ots = rows.find((r) => r.key === "ots_anchoring")!;
        ots.otsState = "PENDING";
        ots.otsVerification = "PENDING";
      });
    fireEvent.click(button());
    await flush(3);
    expect(document.body.textContent).toMatch(/Anchoring status checked:/);
    expect(document.body.textContent).not.toMatch(/Anchoring status checked: (Anchored|Verified)/);
  });

  it("a rate-limited check keeps the page and says the status shown has not changed", async () => {
    await mountPage();
    answer = () => {
      throw Object.assign(new Error("rate limited"), { statusCode: 429 });
    };
    fireEvent.click(button());
    await flush(3);
    expect(screen.queryByTestId("verify-link-notice")).toBeNull();
    expect(screen.getByTestId("verify-matrix-summary-card")).toBeTruthy();
    expect(document.body.textContent).toContain("Too many checks in a short time");
    expect(document.body.textContent).toContain("The status shown has not changed.");
    expect(button().disabled).toBe(false);
  });

  it("a failed check keeps the page and never claims a refresh", async () => {
    await mountPage();
    answer = () => {
      throw Object.assign(new Error("boom"), { statusCode: 503 });
    };
    fireEvent.click(button());
    await flush(3);
    expect(screen.getByTestId("verify-matrix-summary-card")).toBeTruthy();
    expect(document.body.textContent).toContain("The anchoring status could not be checked.");
    expect(document.body.textContent).not.toContain("Anchoring status checked");
  });
});
