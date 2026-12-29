import React from "react";
import {it, expect, vi, afterEach} from "vitest";
import {cleanup, render, fireEvent, screen} from "@testing-library/react";
import {LocaleContext} from "../../lib/locale-context";
import {EvidenceFilters, type EvidenceFilterState} from "../../app/(app)/evidence/components/EvidenceFilters";

afterEach(cleanup);

it("switches the open and closed filter labels without changing the sort key", async () => {
  const change = vi.fn();
  const values: EvidenceFilterState = {
    scope: "active", search: "", status: "all", type: "all", review: "all",
    exportReadiness: "all", caseAssignment: "all", retention: "all", sort: "newest",
    tsaStatus: "", otsStatus: "", verificationDisclosure: "all", verificationStatus: "", acquisition: "all",
  };
  function view(locale: "en" | "de", sort: string) {
    return <LocaleContext.Provider value={{
      locale, mode: "manual", isRTL: false, setLocale: () => undefined,
      setLocaleMode: () => undefined, t: key => String(key),
    }}>
      <EvidenceFilters value={{...values, sort}} onChange={change} />
    </LocaleContext.Provider>;
  }
  const {rerender} = render(view("de", "newest"));
  const trigger = () => document.getElementById("sort-filter")!;
  expect(trigger().textContent).toContain("Neueste zuerst");
  fireEvent.click(trigger());
  fireEvent.click(await screen.findByRole("option", {name: "Älteste zuerst"}));
  expect(change).toHaveBeenCalledWith({...values, sort: "oldest"});
  rerender(view("de", "oldest"));
  expect(trigger().textContent).toContain("Älteste zuerst");
  rerender(view("en", "oldest"));
  expect(trigger().textContent).toContain("Oldest");
});
