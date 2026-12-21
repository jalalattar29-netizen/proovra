"use client";
import type {ReactNode} from "react";
import {useOptionalLocale} from "../locale-context";
import "./layout.css";
export function PublicCompletionSurface({children}:{children:ReactNode}){return <div data-public-completion-ui={useOptionalLocale()==="de"?"de":"en"} style={{display:"contents"}}>{children}</div>;}
