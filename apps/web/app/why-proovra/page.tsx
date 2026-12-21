import type {Metadata} from "next";
import {cookies} from "next/headers";
import {localeFromCookies} from "../../lib/i18n";
import {expansionText} from "../../lib/expansion-copy/text";
import WhyProovraContent from "./WhyProovraContent";
const originalMetadata: Metadata = {
  title: "Why PROOVRA — Move from files to Evidence Records",
  description:
    "Ordinary files lose context as they move through uploads, folders, screenshots, emails, and review workflows. PROOVRA turns sensitive digital material into structured Evidence Records with integrity signals, custody visibility, verification materials, and reviewer-ready outputs.",
};
export async function generateMetadata():Promise<Metadata>{const jar=await cookies();const {locale}=localeFromCookies(name=>jar.get(name)?.value);return {...originalMetadata,title:typeof originalMetadata.title==='string'?expansionText(originalMetadata.title,locale):originalMetadata.title,description:typeof originalMetadata.description==='string'?expansionText(originalMetadata.description,locale):originalMetadata.description};}
export default function WhyProovraPage(){return <WhyProovraContent/>;}
