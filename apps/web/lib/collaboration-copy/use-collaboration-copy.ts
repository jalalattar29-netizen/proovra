"use client";
import {useMemo,useRef} from "react";
import {useOptionalLocale} from "../locale-context";
import {collaborationText} from "./text";
export function useCollaborationCopy(){const locale=useOptionalLocale(),current=useRef(locale);current.current=locale;return useMemo(()=>({get locale(){return current.current;},text:<T,>(value:T):T=>collaborationText(value,current.current),columns:<T extends {header:unknown},>(values:readonly T[]):T[]=>values.map(value=>({...value,header:typeof value.header==="string"?collaborationText(value.header,current.current):value.header}))}),[]);}
