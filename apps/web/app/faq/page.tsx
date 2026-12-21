import type { Metadata } from "next";
import {cookies} from "next/headers";
import {localeFromCookies} from "../../lib/i18n";
import {accountText} from "../../lib/account-copy/text";
import FAQContent from "./FAQContent";
export async function generateMetadata():Promise<Metadata>{const jar=await cookies();const {locale}=localeFromCookies(name=>jar.get(name)?.value);return {title:accountText("FAQ — PROOVRA",locale),description:accountText("Enterprise FAQ for PROOVRA: evidence operations, Evidence Records, verification reports, verification packages, governance, deployment, AI assistance, security review, APIs, and support.",locale)};}
export default function FAQPage(){return <FAQContent/>;}
