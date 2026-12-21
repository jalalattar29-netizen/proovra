import React from "react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {LocaleContext,type LocaleContextValue} from "../../lib/locale-context";
import {accountText} from "../../lib/account-copy/text";
const state=vi.hoisted(()=>({params:'',replace:vi.fn(),token:vi.fn()}));
vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams(state.params),useRouter:()=>({push:state.replace,replace:state.replace}),usePathname:()=>'/auth/verify-email'}));
vi.mock("../../app/providers",()=>({useAuth:()=>({setToken:state.token})}));
vi.mock("../../components/marketing/MarketingHeader",()=>({MarketingHeader:()=>null}));
vi.mock("../../components/mfa-recovery/MfaRecoveryRequestPanel",()=>({MfaRecoveryRequestPanel:()=>null}));
import VerifyEmailPage from "../../app/auth/verify-email/page";
import MfaChallengePage from "../../app/auth/mfa-challenge/page";
function frame(locale:'en'|'de',node:React.ReactNode){return <LocaleContext.Provider value={{locale,mode:'manual',isRTL:false,setLocale:vi.fn(),setLocaleMode:vi.fn(),t:(key:string)=>key} as LocaleContextValue}>{node}</LocaleContext.Provider>;}
const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
beforeEach(()=>{state.replace.mockReset();state.token.mockReset();});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('German email verification preserves password proof and language changes never replay the link',async()=>{
 state.params='token=link-token';const bodies:unknown[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{if(!String(url).includes('/v1/auth/email/verify'))return json(200,{});const body=JSON.parse(String(init?.body));bodies.push(body);return json(403,{error:{code:body.password?'EMAIL_VERIFICATION_PASSWORD_INCORRECT':'EMAIL_VERIFICATION_PASSWORD_REQUIRED'}});}));
 const view=render(frame('de',<VerifyEmailPage/>));await screen.findByRole('heading',{name:accountText('Confirm your password','de')});
 expect(bodies).toEqual([{token:'link-token'}]);view.rerender(frame('en',<VerifyEmailPage/>));await screen.findByRole('heading',{name:'Confirm your password'});expect(bodies).toHaveLength(1);
 view.rerender(frame('de',<VerifyEmailPage/>));fireEvent.change(screen.getByTestId('verify-password-input'),{target:{value:'Wrong-Password-1'}});fireEvent.click(screen.getByRole('button',{name:accountText('Verify my email','de')}));await screen.findByTestId('verify-password-error');
 expect(bodies).toEqual([{token:'link-token'},{token:'link-token',password:'Wrong-Password-1'}]);expect(state.token).not.toHaveBeenCalled();expect(state.replace).not.toHaveBeenCalled();
});
it('German MFA enrollment preserves the secret and recovery codes and waits for acknowledgement',async()=>{
 state.params='enroll=1&next=/cases';const calls:string[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>{const p=new URL(String(url),'http://api.test').pathname;calls.push(p);if(p.endsWith('/enroll/start'))return json(200,{factorId:'f1',otpauthUri:'otpauth://totp/x?secret=ABC',secretBase32:'ABC'});if(p.endsWith('/enroll/verify'))return json(200,{factorId:'f1',recoveryCodes:['AAAAA-BBBBB','CCCCC-DDDDD']});if(p.endsWith('/enrollment/complete'))return json(200,{token:'t',user:{id:'u'}});throw Error('Unexpected mocked request '+p);}));
 render(frame('de',<MfaChallengePage/>));expect((await screen.findByText('ABC')).tagName).toBe('CODE');fireEvent.change(screen.getByLabelText(accountText('Six-digit authenticator code','de')),{target:{value:'123456'}});fireEvent.click(screen.getByRole('button',{name:accountText('Verify and continue','de')}));await screen.findByText('AAAAA-BBBBB');expect(screen.getByText('CCCCC-DDDDD')).toBeTruthy();expect(state.replace).not.toHaveBeenCalled();expect(calls).not.toContain('/v1/auth/mfa/enrollment/complete');fireEvent.click(screen.getByRole('button',{name:accountText('I saved them, continue','de')}));await waitFor(()=>expect(state.replace).toHaveBeenCalledWith('/cases'));
});
