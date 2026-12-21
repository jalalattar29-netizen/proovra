import {cookies} from "next/headers";
import {localeFromCookies} from "../i18n";
import {assuranceText} from "./text";
export async function trustMetadata(){const jar=await cookies(),{locale}=localeFromCookies(name=>jar.get(name)?.value);return {title:assuranceText("Trust Center",locale),description:assuranceText("Trust, security, privacy, and",locale)+" "+assuranceText("verification documentation.",locale)};}
