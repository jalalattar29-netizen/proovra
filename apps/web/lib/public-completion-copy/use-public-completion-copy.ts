"use client";
import {useMemo,useRef} from "react";
import {useOptionalLocale} from "../locale-context";
import {publicCompletionText} from "./text";
export function usePublicCompletionCopy(forcedLocale?:"en"){const selected=useOptionalLocale(),locale=forcedLocale??selected,current=useRef(locale);current.current=locale;return useMemo(()=>({get locale(){return current.current;},text:<T,>(value:T):T=>publicCompletionText(value,current.current),columns:<T extends {header:unknown},>(values:readonly T[]):T[]=>values.map(value=>({...value,header:typeof value.header==="string"?publicCompletionText(value.header,current.current):value.header}))}),[]);}
