"use client";
import type {ReactNode} from "react";
import {usePathname} from "next/navigation";
import {PlatformAdminEnglishScope} from "../assurance-copy/PlatformAdminEnglishScope";
/** Error boundaries can render outside the admin layout that normally supplies this scope. */
export function RouteErrorLocaleScope({children}:{children:ReactNode}){
 const pathname=usePathname()??"";
 return pathname==="/admin"||pathname.startsWith("/admin/")?<PlatformAdminEnglishScope>{children}</PlatformAdminEnglishScope>:<>{children}</>;
}
