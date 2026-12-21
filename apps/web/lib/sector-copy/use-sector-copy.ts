"use client";
import "./layout.css";
import {useOptionalLocale} from "../locale-context";
import {sectorText} from "./text";
export function useSectorCopy(){const locale=useOptionalLocale();return {locale,text:<T,>(value:T):T=>sectorText(value,locale)};}
