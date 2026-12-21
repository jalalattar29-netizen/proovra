"use client";
import "./layout.css";
import {useMemo,useRef} from "react";
import {useOptionalLocale} from "../locale-context";
import {expansionText,expansionPlural} from "./text";
export function useExpansionCopy(){const locale=useOptionalLocale(),current=useRef(locale);current.current=locale;return useMemo(()=>({get locale(){return current.current;},text:<T,>(v:T):T=>expansionText(v,current.current),plural:(noun:string,singular:boolean)=>expansionPlural(noun,singular,current.current)}),[]);}
