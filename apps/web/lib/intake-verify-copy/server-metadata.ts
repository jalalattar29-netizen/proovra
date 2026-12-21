import type {Metadata} from "next";
import {cookies} from "next/headers";
import {localeFromCookies} from "../i18n";
import {intakeVerifyText} from "./text";
export async function intakeVerifyMetadata(metadata:Metadata):Promise<Metadata>{const jar=await cookies();const {locale}=localeFromCookies(name=>jar.get(name)?.value);return {...metadata,title:typeof metadata.title==='string'?intakeVerifyText(metadata.title,locale):metadata.title,description:typeof metadata.description==='string'?intakeVerifyText(metadata.description,locale):metadata.description};}
