"use client";
import "../expansion-copy/layout.css";
import "./layout.css";
import {useMemo,useRef} from "react";
import {useOptionalLocale} from "../locale-context";
import {businessText,businessPlural} from "./text";
export function useBusinessCopy(){const locale=useOptionalLocale(),current=useRef(locale);current.current=locale;return useMemo(()=>({get locale(){return current.current;},text:<T,>(v:T):T=>businessText(v,current.current),plural:(noun:string,singular:boolean)=>businessPlural(noun,singular,current.current)}),[]);}
