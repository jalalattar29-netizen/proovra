"use client";
import type {ReactNode} from "react";
import {useOptionalLocale} from "../locale-context";
import "./layout.css";
export function CollaborationSurface({children}:{children:ReactNode}){return <div data-collaboration-ui={useOptionalLocale()==="de"?"de":undefined} style={{display:"contents"}}>{children}</div>;}
