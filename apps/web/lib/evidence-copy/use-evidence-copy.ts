"use client";
import "../expansion-copy/layout.css";
import "./layout.css";
import {useMemo,useRef} from "react";
import {useOptionalLocale} from "../locale-context";
import {evidenceText,evidencePlural} from "./text";
export function useEvidenceCopy(){const locale=useOptionalLocale(),current=useRef(locale);current.current=locale;return useMemo(()=>({get locale(){return current.current;},text:<T,>(v:T):T=>evidenceText(v,current.current),plural:(noun:string,singular:boolean)=>evidencePlural(noun,singular,current.current)}),[]);}
