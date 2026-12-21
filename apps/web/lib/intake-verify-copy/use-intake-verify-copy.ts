"use client";
import "../expansion-copy/layout.css";
import "./layout.css";
import {useMemo,useRef} from "react";
import {useOptionalLocale} from "../locale-context";
import {intakeVerifyText,intakeVerifyPlural} from "./text";
export function useIntakeVerifyCopy(){const locale=useOptionalLocale(),current=useRef(locale);current.current=locale;return useMemo(()=>({get locale(){return current.current;},text:<T,>(v:T):T=>intakeVerifyText(v,current.current),plural:(noun:string,singular:boolean)=>intakeVerifyPlural(noun,singular,current.current)}),[]);}
