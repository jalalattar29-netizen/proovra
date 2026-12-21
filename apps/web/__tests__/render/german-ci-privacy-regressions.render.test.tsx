import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import PrivacyPreferencesLauncher from "../../components/privacy/PrivacyPreferencesLauncher";
import { privateCoordinateDisclosurePaths } from "../../../../e2e/updated-report/_privacy-assertions";
import { documentLanguage } from "../../lib/i18n-english-only";
vi.mock("../../lib/consent", () => ({openCookiePreferences:vi.fn()}));
afterEach(cleanup);
it("valid expiry timestamps are not coordinates, including the observed CI collision",()=>{
 expect(privateCoordinateDisclosurePaths({link:{expiresAtUtc:"2027-03-21T03:07:52.525Z"}},["52.52","13.40"])).toEqual([]);
});
it.each([{lat:52.520008},{lng:13.404954},{point:[52.52,13.4]},{text:"GPS: 52.52, 13.40"},{encoded:'{"lat":52.520008}'},{date:"invalid 2027-03-21T03:07:52.525Z"}])("still detects private coordinate material in %j",value=>{
 expect(privateCoordinateDisclosurePaths(value,["52.52","13.40"]).length).toBeGreaterThan(0);
});
it("unrelated numbers and strings remain unaffected",()=>{expect(privateCoordinateDisclosurePaths({version:1,text:"Report",time:"2026-12-21T03:07:41.521Z"},["52.52","13.40"])).toEqual([]);});
it.each(["ar","de","en"])("owner admin stays English/LTR for %s while customer locale remains available",locale=>{
 expect(documentLanguage(locale,"/admin")).toEqual({lang:"en",dir:"ltr"});
 expect(documentLanguage(locale,"/admin/platform/runbooks/missing")).toEqual({lang:"en",dir:"ltr"});
 expect(documentLanguage(locale,"/home").lang).toBe(locale);
 if(locale==="ar")expect(documentLanguage(locale,"/home").dir).toBe("rtl");
});
it("a standalone page's content precedes the fallback launcher in actual DOM focus order",()=>{
 render(<><PrivacyPreferencesLauncher/><main><a href="/admin">Admin overview</a></main></>);
 const button=screen.getByRole("button",{name:"Open privacy preferences"}),link=screen.getByRole("link",{name:"Admin overview"});
 expect(link.compareDocumentPosition(button)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(button.parentElement).toBe(document.body);
});
it("still docks inside an offered slot and remains available",async()=>{
 render(<><PrivacyPreferencesLauncher/><main><a href="/home">Home</a><span data-privacy-preferences-slot=""/></main></>);
 await waitFor(()=>expect(screen.getByRole("button",{name:"Open privacy preferences"}).parentElement?.hasAttribute("data-privacy-preferences-slot")).toBe(true));
});
