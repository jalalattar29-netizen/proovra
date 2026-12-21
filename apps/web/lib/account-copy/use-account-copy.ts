"use client";
import "./layout.css";
import {useMemo,useRef} from "react";
import {useOptionalLocale} from "../locale-context";
import {accountText} from "./text";
/** Stable identity: changing language must never restart an auth effect or request. */
export function useAccountCopy(){
  const locale=useOptionalLocale();
  const current=useRef(locale);current.current=locale;
  return useMemo(()=>({get locale(){return current.current;},text:<T,>(value:T):T=>accountText(value,current.current)}),[]);
}
