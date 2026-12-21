import type {ReactNode} from "react";
import {PublicCompletionSurface} from "../../../lib/public-completion-copy/PublicCompletionSurface";
import EnterpriseSurfaceLayout from "../../../components/surface/EnterpriseSurfaceLayout";
/** Display wrapper: preserves the original public landmark or enterprise visibility gate. */
export default function Layout({children}:{children:ReactNode}){return <EnterpriseSurfaceLayout><PublicCompletionSurface>{children}</PublicCompletionSurface></EnterpriseSurfaceLayout>;}
