import React from "react";
import {createHash,webcrypto} from "node:crypto";
import {afterEach,describe,expect,it,vi} from "vitest";
import {act,cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {dict,type Locale} from "@proovra/shared/i18n";
import {LocaleContext} from "../../lib/locale-context";
import {setActiveWorkspaceId,setApiToken,WORKSPACE_HEADER} from "../../lib/api";
vi.mock("../../lib/sentry",()=>({captureException:()=>undefined}));
// Consent does not read or upload a file. Real file hashing is checked in the
// native browser acceptance cases; any invocation here is an unexpected action.
vi.mock("../../lib/uploads/streaming-sha256",()=>({sha256Base64OfBlob:()=>{throw Error("No file may be hashed during consent");}}));
import ExternalIntakePage from "../../app/intake/[token]/page";
function resolvedParams<T extends object>(value:T):Promise<T>{const p=Promise.resolve(value) as Promise<T>&{status?:string;value?:T};p.status="fulfilled";p.value=value;return p;}
function Frame({children,locale}:{children:React.ReactNode;locale:Locale}){return <LocaleContext.Provider value={{locale,mode:"manual",isRTL:false,setLocale:()=>undefined,setLocaleMode:()=>undefined,t:key=>dict[locale][key]||dict.en[key]}}>{children}</LocaleContext.Provider>;}
afterEach(()=>{cleanup();vi.unstubAllGlobals();setApiToken(null);setActiveWorkspaceId(null);window.sessionStorage.clear();});
describe("German intake preserves canonical consent",()=>{
 it.each(["en","de"] as const)("%s changes interface copy without changing the consent artefact or anonymous transport",async locale=>{
  const consentText="Customer consent: original unchanged $& ä",session={id:"5e551045-0000-4000-8000-0000000000f1",status:"UPLOAD_STARTED",consentAcceptedAtUtc:null,expiresAtUtc:"2099-12-17T09:00:00.000Z"};
  const link={workflowTemplateSlug:"general-evidence-record",workflowTemplateName:"Closed",workflowTemplateDescription:"Customer instructions",workflowTemplateLocationRequirement:"NONE",workflowTemplatePlanMode:"FREEFORM",steps:[],intakeMode:"EXTERNAL_REUSABLE",isAnonymous:true,consentPolicyVersion:"fixture-policy-v1",consentDisclosureText:consentText,allowedAcceptedKinds:[],maxFileCountPerSession:null,maxBytesPerSession:null,maxFileBytes:null,expiresAtUtc:session.expiresAtUtc,locationPolicy:"NONE"};
  const calls:Array<{url:string;init:RequestInit}>=[];
  vi.stubGlobal("crypto",webcrypto);vi.stubGlobal("fetch",vi.fn(async (input:RequestInfo|URL,init:RequestInit={})=>{const url=String(input);calls.push({url,init});if(init.method==="GET")return new Response(JSON.stringify({link,session,request:null,resumed:false,parts:[]}),{status:200,headers:{"content-type":"application/json"}});if(init.method==="POST"&&url.endsWith("/consent")){const body=JSON.parse(String(init.body));return new Response(JSON.stringify({session:{...session,consentAcceptedAtUtc:body.consent.acceptedAtUtc}}),{status:200,headers:{"content-type":"application/json"}});}throw Error("Unexpected request "+url);}));
  setApiToken("must-not-be-sent");setActiveWorkspaceId("11111111-1111-4111-8111-111111111111");
  const view=render(<Frame locale={locale}><ExternalIntakePage params={resolvedParams({token:"pwi_v1_translation_fixture"})}/></Frame>);
  await screen.findByText(consentText);expect(screen.getByText("Closed")).toBeTruthy();expect(screen.getByRole("heading",{level:1}).textContent).toBe(locale==="de"?"Vor dem Hochladen":"Before you upload");
  await act(async()=>{fireEvent.click(view.container.querySelector('[data-intake-ack="terms"]')!);});await act(async()=>{fireEvent.click(view.container.querySelector('[data-intake-consent-continue]')!);});
  await waitFor(()=>expect(view.container.querySelector('[data-intake-phase="upload"]')).toBeTruthy());
  const posts=calls.filter(c=>c.init.method==="POST");expect(posts).toHaveLength(1);const c=JSON.parse(String(posts[0].init.body)).consent;expect(c).toMatchObject({policyVersion:"fixture-policy-v1",disclosureTextHash:createHash("sha256").update(consentText).digest("hex"),termsAcknowledged:true,identityDisclosed:false,ipHash:null});
  for(const call of calls){const headers=new Headers(call.init.headers);expect(call.init.credentials).toBe("omit");expect(headers.get("authorization")).toBeNull();expect(headers.get(WORKSPACE_HEADER)).toBeNull();}
 });
 it("keeps an unavailable German link a refusal, without an upload action",async()=>{vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({error:{code:"LINK_NO_LONGER_AVAILABLE",message:"unavailable"}}),{status:410,headers:{"content-type":"application/json"}})));const view=render(<Frame locale="de"><ExternalIntakePage params={resolvedParams({token:"pwi_v1_unavailable"})}/></Frame>);await waitFor(()=>expect(view.container.querySelector('[data-intake-phase="link_unavailable"]')).toBeTruthy());expect(view.container.querySelector('input[type="file"]')).toBeNull();expect(view.container.textContent).not.toContain("This link cannot be opened");});
});
