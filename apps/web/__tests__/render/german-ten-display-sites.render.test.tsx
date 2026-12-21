import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleContext, type LocaleContextValue } from "../../lib/locale-context";
import { archiveImpactCount, duplicateReferenceDisplay, reviewActorFallback, sessionStateStatus, verificationPageDisplay } from "../../lib/translation-closure-copy";
import type { BasicVerification } from "@proovra/shared";
const calls = vi.hoisted(() => ({impact: vi.fn()}));
vi.mock("../../lib/api/collaboration-teams", () => ({getTeamArchiveImpact: calls.impact}));
vi.mock("../../components/navigation/MainLandmarkContext", () => ({useMainLandmarkOwned: () => true}));
vi.mock("../../lib/platform-context/PlatformContextProvider", () => ({usePlatformContext: () => ({state: {name: "READY"}, envelope: {recoveryActions: []}, refresh: vi.fn()})}));
import {SignedOutAppState, SessionEndedNotice} from "../../components/navigation/SignedOutAppState";
import {ArchiveTeamDialog} from "../../app/(app)/collaboration-teams/[teamId]/_components/ArchiveTeamDialog";
import BasicVerificationView from "../../app/verify/[token]/BasicVerificationView";
function frame(locale: "en" | "de", node: React.ReactNode) {
  return <LocaleContext.Provider value={{locale, mode:"manual",isRTL:false,setLocale:vi.fn(),setLocaleMode:vi.fn(),t:(key: string)=>key} as LocaleContextValue}>{node}</LocaleContext.Provider>;
}
afterEach(() => {cleanup(); calls.impact.mockReset();});
it("updates actual session status labels when changing locale", () => {
 const view=render(frame("de",<SignedOutAppState pathname="/cases"/>));
 expect(view.container.textContent).toContain("Anmelden");
 expect(view.container.textContent).not.toContain("Sign in");
 view.rerender(frame("en",<SignedOutAppState pathname="/cases"/>));
 expect(view.container.textContent).toContain("Sign in");
 view.rerender(frame("de",<SessionEndedNotice pathname="/cases" onContinue={()=>{}}/>));
 expect(view.container.textContent).toContain("Sitzung beendet");
});
describe.each([0,1,2,100])("archive impact %s", n => {
 it.each(["members","grants","tasks","invites"] as const)("uses whole German %s phrases and English parity", kind => {
  expect(archiveImpactCount(kind,n,"de")).toMatch(new RegExp("^"+n+" "));
  expect(archiveImpactCount(kind,n,"de")).not.toMatch(/members?|tasks?|invitations?|grants?/i);
  expect(archiveImpactCount(kind,n,"en")).toMatch(new RegExp("^"+n+" "));
  if(kind==="tasks")expect(archiveImpactCount(kind,n,"de")).toContain(n===1?"Aufgabe wird":"Aufgaben werden");
 });
});
it("translates actual archive preview without refetching or changing exact confirmation/payload", async () => {
 calls.impact.mockResolvedValue({acceptedMembers:2,caseGrants:1,openAssignments:2,pendingInvites:1,unavailable:["case_access_through_team","unrecognized_server_key"],preserved:["team_record","membership_history"],restore:{requestable:true}});
 const confirm=vi.fn(),name="Report Team ß  ",reason="Report — customer reason";
 const node=<ArchiveTeamDialog teamId="synthetic-team" teamName={name} busy={false} onCancel={()=>{}} onConfirm={confirm}/>;
 const view=render(frame("de",node));
 await waitFor(()=>expect(screen.getByTestId("archive-impact-tasks").textContent).toBe("2 offene Aufgaben werden abgebrochen"));
 expect(view.container.textContent).not.toContain("Access to Cases granted");
 expect(view.container.textContent).toContain("unrecognized_server_key");
 fireEvent.change(screen.getByTestId("archive-confirm-name"),{target:{value:name.trim()}});
 expect((screen.getByTestId("archive-team-submit") as HTMLButtonElement).disabled).toBe(true);
 view.rerender(frame("en",node));
 expect(screen.getByTestId("archive-impact-tasks").textContent).toBe("2 open tasks will be cancelled");
 expect(calls.impact).toHaveBeenCalledTimes(1);
 fireEvent.change(screen.getByTestId("archive-confirm-name"),{target:{value:name}});
 fireEvent.change(screen.getByTestId("archive-reason"),{target:{value:reason}});
 fireEvent.click(screen.getByTestId("archive-team-submit"));
 expect(confirm).toHaveBeenCalledExactlyOnceWith({confirmName:name,reason});
});
it("keeps archive failure fail-closed in German", async () => {
 calls.impact.mockRejectedValue(new Error("synthetic"));
 render(frame("de",<ArchiveTeamDialog teamId="t" teamName="Report" busy={false} onCancel={()=>{}} onConfirm={vi.fn()}/>));
 await waitFor(()=>expect(screen.queryByTestId("archive-impact")).toBeNull());
 expect(screen.queryByTestId("archive-team-submit")).toBeNull();
});
it("only changes known owned labels; unknown values and reference IDs survive", () => {
 expect(verificationPageDisplay("Withdrawn","de")).toBe("Zurückgezogen");
 expect(verificationPageDisplay("Available · Verification only","de")).toBe("Verfügbar · Nur Verifizierung");
 expect(verificationPageDisplay("future_state Report","de")).toBe("future_state Report");
 expect(verificationPageDisplay("Withdrawn","en")).toBe("Withdrawn");
 expect(duplicateReferenceDisplay("Evidence ref 00c1ß","de")).toBe("Beweismittel-Ref. 00c1ß");
 expect(duplicateReferenceDisplay("Customer Evidence ref abc","de")).toBe("Customer Evidence ref abc");
 expect(reviewActorFallback("owner","de")).toBe("den Beweismitteleigentümer");
 expect(sessionStateStatus("ended","en")).toBe("Session ended");
});
const at="2026-09-01T00:00:00.000Z";
function basic(issued=false,sealed=false): BasicVerification {return {schema:"PROOVRA_BASIC_VERIFICATION",version:1,checkedAtUtc:at,original:{state:"verified",basis:"SIGNATURE_AND_FINGERPRINT_AND_CUSTODY_CHAIN",checks:{fingerprintMatchesSignedHash:true,signatureValid:true,custodyChainValid:true},fileSha256:"a".repeat(64),fingerprintHash:"b".repeat(64),capturedAtUtcDeclared:null,finalizedAtUtc:at},timestamp:{state:"not_issued",basis:null,tokenTimeUtc:null},anchoring:{state:"not_issued",otsState:"NOT_REQUESTED",anchoredAtUtc:null,bitcoinTxid:null},report:{issued,latestVersion:issued?2:null,issuedAtUtc:issued?at:null,digestRecorded:issued,sha256:issued?"c".repeat(64):null},package:{issued,certifiesReportVersion:issued?2:null,assembledAtUtc:issued?at:null,sealed,packageSha256:issued?"d".repeat(64):null,sealKeyFingerprint:sealed?"e".repeat(64):null,latestReportLacksPackage:false}} as unknown as BasicVerification;}
it.each([[false,false],[true,false],[true,true]])("localizes Basic Verify issued=%s sealed=%s while preserving claims and digests", (issued,sealed)=>{
 const data=basic(issued,sealed),before=JSON.stringify(data),view=render(frame("de",<BasicVerificationView data={data}/>));
 expect(view.container.textContent).not.toContain("No report has been issued for this record.");
 expect(view.container.textContent).not.toContain("No verification package has been issued");
 expect(view.container.textContent).not.toContain("The package file PROOVRA issued has SHA-256");
 expect(view.container.textContent).toContain("a".repeat(64));
 expect(JSON.stringify(data)).toBe(before);
 view.rerender(frame("en",<BasicVerificationView data={data}/>));
 if(!issued)expect(view.container.textContent).toContain("No report has been issued for this record.");
 expect(JSON.stringify(data)).toBe(before);
});
it("keeps an unregistered package seal untrusted and displays its limitation in German",()=>{
 const data=basic(true,true);data.package.sealKeyFingerprint=null;
 const before=JSON.stringify(data),view=render(frame("de",<BasicVerificationView data={data}/>));
 expect(view.container.textContent).toContain("Das Siegel allein belegt daher nicht");
 expect(view.container.textContent).not.toContain("It is sealed by a key");
 expect(JSON.stringify(data)).toBe(before);
});
it.each([
 {state:"not_issued",basis:null,needle:"kein vertrauenswürdiger Zeitstempel"},
 {state:"pending",basis:null,needle:"noch nicht abgeschlossen"},
 {state:"failed",basis:null,needle:"nicht erfolgreich validiert"},
 {state:"not_checked",basis:"TOKEN_RECORDED_NOT_VALIDATED",needle:"nicht als vertrauenswürdiger Zeitstempel"},
 {state:"not_checked",basis:"TOKEN_RECORDED_IMPRINT_NOT_COMPARED",needle:"nicht mit diesem Datensatz gespeichert"},
])("localizes timestamp $state/$basis without changing its verification result",({state,basis,needle})=>{
 const data=basic();Object.assign(data.timestamp,{state,basis,tokenTimeUtc:at});const before=JSON.stringify(data);
 const view=render(frame("de",<BasicVerificationView data={data}/>));expect(view.container.textContent).toContain(needle);
 expect(JSON.stringify(data)).toBe(before);
 view.rerender(frame("en",<BasicVerificationView data={data}/>));expect(JSON.stringify(data)).toBe(before);
});
