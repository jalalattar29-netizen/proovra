import type {ReactNode} from "react";
import {PublicCompletionSurface} from "../../../lib/public-completion-copy/PublicCompletionSurface";
/** Display wrapper: preserves the original public landmark or enterprise visibility gate. */
export default function Layout({children}:{children:ReactNode}){return <PublicCompletionSurface>{children}</PublicCompletionSurface>;}
