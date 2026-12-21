"use client";
import "../expansion-copy/layout.css";
import "./layout.css";
import {useMemo,useRef} from "react";
import {useOptionalLocale} from "../locale-context";
import {assuranceText,assurancePlural} from "./text";
export function useAssuranceCopy(){const locale=useOptionalLocale(),current=useRef(locale);current.current=locale;return useMemo(()=>({get locale(){return current.current;},text:<T,>(v:T):T=>assuranceText(v,current.current),plural:(noun:string,singular:boolean)=>assurancePlural(noun,singular,current.current)}),[]);}
