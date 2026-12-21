"use client";
import {useMemo,useRef} from "react";
import {useOptionalLocale} from "../locale-context";
import {advancedText} from "./text";
export function useAdvancedCopy(){const locale=useOptionalLocale(),current=useRef(locale);current.current=locale;return useMemo(()=>({get locale(){return current.current;},text:<T,>(value:T):T=>advancedText(value,current.current),columns:<T extends {header:unknown},>(values:readonly T[]):T[]=>values.map(value=>({...value,header:typeof value.header==="string"?advancedText(value.header,current.current):value.header}))}),[]);}
