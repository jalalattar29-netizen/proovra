"use client";

/**
 * Phase IA-surface-tier — ENTERPRISE-tier route group gate.
 *
 * Re-exports the shared `EnterpriseSurfaceLayout` so every page in
 * this directory inherits the surface-tier visibility check. Non-
 * eligible users hitting this URL directly get 404'd by `SurfaceGate`
 * via Next.js `notFound()`.
 */

import type {ReactNode} from "react";
import EnterpriseSurfaceLayout from "../../../components/surface/EnterpriseSurfaceLayout";
import {AssuranceSurface} from "../../../lib/assurance-copy/AssuranceSurface";
export default function SecurityCenterLayout({children}:{children:ReactNode}){return <AssuranceSurface><EnterpriseSurfaceLayout>{children}</EnterpriseSurfaceLayout></AssuranceSurface>;}
