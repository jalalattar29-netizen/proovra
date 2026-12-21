"use client";
import {useContext,type ReactNode} from "react";
import {LocaleContext} from "../locale-context";
import {translations} from "../i18n";
/** Display boundary only. It never writes preferences or changes auth, gates or requests. */
export function PlatformAdminEnglishScope({children}:{children:ReactNode}){
 const parent=useContext(LocaleContext);
 const value=parent?{...parent,locale:"en" as const,isRTL:false,t:(key:keyof typeof translations.en)=>translations.en[key]}:null;
 return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}
