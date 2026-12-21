"use client";
import "../expansion-copy/layout.css";
import {useMemo,useRef} from "react";
import {useOptionalLocale} from "../locale-context";
import {casesText,casesPlural} from "./text";
export function useCasesCopy(){const locale=useOptionalLocale(),current=useRef(locale);current.current=locale;return useMemo(()=>({get locale(){return current.current;},text:<T,>(v:T):T=>casesText(v,current.current),plural:(noun:string,singular:boolean)=>casesPlural(noun,singular,current.current)}),[]);}
