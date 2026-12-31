import React from "react";
import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { WhatReviewerSees } from "../../components/verify-demo/WhatReviewerSees";
import { LocaleContext } from "../../lib/locale-context";

it("translates the review cards and keeps the original filename in both languages", () => {
  for (const locale of ["de", "en"] as const) {
    const html = renderToStaticMarkup(
      <LocaleContext.Provider value={{ locale, mode: "manual", isRTL: false,
        setLocale: () => undefined, setLocaleMode: () => undefined, t: key => String(key) }}>
        <WhatReviewerSees />
      </LocaleContext.Provider>,
    );
    expect(html).toContain("Document_Contract.pdf");
    for (const label of ["File Integrity", "Digital Signature", "Access events", "Original File", "Timestamp Validation", "Supporting Materials"]) {
      expect(html.includes(label)).toBe(locale === "en");
    }
    if (locale === "de") expect(html).toContain("Digitale Signatur");
  }
});
