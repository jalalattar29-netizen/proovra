"use client";
import {useMemo,useRef} from "react";
import {useOptionalLocale} from "../locale-context";
import {closureText} from "./text";
export function useClosureCopy(forcedLocale?:"en"){const selected=useOptionalLocale(),locale=forcedLocale??selected,current=useRef(locale);current.current=locale;return useMemo(()=>({get locale(){return current.current;},text:<T,>(value:T):T=>closureText(value,current.current),columns:<T extends {header:unknown},>(values:readonly T[]):T[]=>values.map(value=>({...value,header:typeof value.header==="string"?closureText(value.header,current.current):value.header}))}),[]);}
