import { dict } from "@proovra/shared/i18n";
import { ACCOUNT_MESSAGES } from "./messages";
const german = new Map<string,string>();
for(const key of Object.keys(dict.en) as Array<keyof typeof dict.en>) {
  const en = dict.en[key]; const de = dict.de[key as keyof typeof dict.de];
  if(typeof en === "string" && typeof de === "string") german.set(en,de);
}
for(const row of ACCOUNT_MESSAGES) german.set(row.en,row.de);
const escape = (text:string) => text.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const templates = ACCOUNT_MESSAGES.filter(r=>/\{\d+\}/.test(r.en)).map(r=>({
  pattern:new RegExp("^"+r.en.split(/\{\d+\}/).map(escape).join("([\\s\\S]*?)")+"$"),translated:r.de,
}));
export function accountText<T>(value:T,locale:string):T {
  if(locale!=="de"||typeof value!=="string") return value;
  const normalized=value.replace(/\s+/g," ").trim();
  const translated=german.get(normalized);
  if(translated===undefined) for(const row of templates){
    const match=value.match(row.pattern);
    if(match) return row.translated.replace(/\{(\d+)\}/g,(_token,index:string)=>match[Number(index)+1]??"") as T;
  }
  if(translated===undefined) return value;
  return ((value.match(/^\s*/)?.[0]??"")+translated+(value.match(/\s*$/)?.[0]??"")) as T;
}
