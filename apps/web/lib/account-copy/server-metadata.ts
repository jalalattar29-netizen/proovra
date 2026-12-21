import type {Metadata} from "next";
import {cookies} from "next/headers";
import {localeFromCookies} from "../i18n";
import {accountText} from "./text";
export async function accountMetadata(metadata:Metadata):Promise<Metadata>{
  const jar=await cookies();const {locale}=localeFromCookies(name=>jar.get(name)?.value);
  return {...metadata,
    title:typeof metadata.title==="string"?accountText(metadata.title,locale):metadata.title,
    description:typeof metadata.description==="string"?accountText(metadata.description,locale):metadata.description,
  };
}
