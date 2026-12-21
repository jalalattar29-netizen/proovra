import React from "react";
import {afterEach,describe,expect,it,vi} from "vitest";
import {act,cleanup,fireEvent,render,screen} from "@testing-library/react";
import {dict,type Locale} from "@proovra/shared/i18n";
import {LocaleContext} from "../../lib/locale-context";
import {casesText} from "../../lib/cases-copy/text";
import {CASE_MESSAGES} from "../../lib/cases-copy/messages";
import {CaseStatusSelect} from "../../components/cases-experience/simple-case-detail/CaseStatusSelect";
import {StatusChangeModal} from "../../components/cases-experience/matter-modals/StatusChangeModal";
afterEach(cleanup);
function Frame({children,locale="de"}:{children:React.ReactNode;locale?:Locale}){return <LocaleContext.Provider value={{locale,mode:"manual",isRTL:false,setLocale:()=>undefined,setLocaleMode:()=>undefined,t:key=>dict[locale][key]||dict.en[key]}}>{children}</LocaleContext.Provider>;}
describe("German case UI preserves customer values and actions",()=>{
 it("keeps every owned German message nonempty and English unchanged",()=>{expect(CASE_MESSAGES.length).toBeGreaterThan(350);for(const r of CASE_MESSAGES){expect(r.de.trim()).not.toBe("");expect(casesText(r.en,"en")).toBe(r.en);if(!/\{\d+\}/.test(r.en))expect(casesText(r.en,"de")).toBe(r.de);}expect(new Set(CASE_MESSAGES.map(r=>r.en)).size).toBe(CASE_MESSAGES.length);});
 it("preserves names, filenames, hash bytes and template substitutions",()=>{for(const value of ["Customer Insurance Claim α $&","Customer $& ä.pdf","OPEN","case-123","a".repeat(64)])expect(casesText(value,"de")).toBe(value);expect(casesText('Delete "Customer $& ä"?',"de")).toBe('„Customer $& ä“ löschen?');});
 it("renders German status choices and emits the original enum",()=>{const choose=vi.fn();render(<Frame><CaseStatusSelect value="OPEN" options={[{value:"OPEN",label:"Open"},{value:"CLOSED",label:"Closed"}]} onSelect={choose}/></Frame>);fireEvent.click(screen.getByRole("button",{name:"Fallstatus"}));fireEvent.click(screen.getByRole("option",{name:/Abgeschlossen/}));expect(choose).toHaveBeenCalledWith("CLOSED");});
 it("keeps confirmation safeguards and submits the original status and reason",async()=>{const submit=vi.fn(async()=>({ok:true}));render(<Frame><StatusChangeModal open fromStatus="OPEN" toStatus="CLOSED" onClose={()=>undefined} onSubmit={submit}/></Frame>);expect(screen.getByText(/Legal Hold/)).toBeTruthy();fireEvent.change(screen.getByRole("textbox"),{target:{value:"Customer $& handoff"}});await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"Status ändern"}));});expect(submit).toHaveBeenCalledWith("CLOSED","Customer $& handoff");});
 it("switches an open menu to German without selecting or changing its enum",()=>{const choose=vi.fn(),options=[{value:"OPEN",label:"Open"},{value:"CLOSED",label:"Closed"}];const view=render(<Frame locale="en"><CaseStatusSelect value="OPEN" options={options} onSelect={choose}/></Frame>);fireEvent.click(screen.getByRole("button",{name:"Case status"}));view.rerender(<Frame locale="de"><CaseStatusSelect value="OPEN" options={options} onSelect={choose}/></Frame>);expect(screen.getByRole("option",{name:/Abgeschlossen/})).toBeTruthy();expect(choose).not.toHaveBeenCalled();});
 it("keeps the original English control text",()=>{render(<Frame locale="en"><CaseStatusSelect value="OPEN" options={[{value:"OPEN",label:"Open"}]} onSelect={()=>undefined}/></Frame>);expect(screen.getByRole("button",{name:"Case status"})).toBeTruthy();});
});
