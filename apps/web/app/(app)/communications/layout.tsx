"use client";
import type {ReactNode} from "react";
import {CollaborationSurface} from "../../../lib/collaboration-copy/CollaborationSurface";
import EnterpriseSurfaceLayout from "../../../components/surface/EnterpriseSurfaceLayout";
export default function CollaborationLayout({children}:{children:ReactNode}){return <CollaborationSurface><EnterpriseSurfaceLayout>{children}</EnterpriseSurfaceLayout></CollaborationSurface>;}
