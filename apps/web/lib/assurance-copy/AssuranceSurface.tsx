"use client";
import type {ReactNode} from "react";
import {useOptionalLocale} from "../locale-context";
import "./layout.css";
export function AssuranceSurface({children}:{children:ReactNode}){const locale=useOptionalLocale();return <div data-assurance-ui={locale==="de"?"de":undefined} style={{display:"contents"}}>{children}</div>;}
