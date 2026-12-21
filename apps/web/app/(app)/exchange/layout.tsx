"use client";
import type {ReactNode} from "react";
import EnterpriseSurfaceLayout from "../../../components/surface/EnterpriseSurfaceLayout";
import {AdvancedSurface} from "../../../lib/advanced-copy/AdvancedSurface";
export default function AdvancedLayout({children}:{children:ReactNode}){return <AdvancedSurface><EnterpriseSurfaceLayout>{children}</EnterpriseSurfaceLayout></AdvancedSurface>;}
