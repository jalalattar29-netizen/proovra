import {cookies} from "next/headers";
import {localeFromCookies} from "../i18n";
import {USE_CASES} from "../../components/use-case-data";
import {sectorText} from "./text";
/** Uses the same persisted locale as RootLayout; route and document identity stay unchanged. */
export async function sectorMetadata(key:string){
 const jar=await cookies();
 const {locale}=localeFromCookies(name=>jar.get(name)?.value);
 const content=USE_CASES[key];
 return {title:sectorText(content.eyebrow,locale),description:sectorText(content.subhead,locale)};
}
