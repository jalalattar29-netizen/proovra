import {casesText,casesPlural} from "../cases-copy/text";
import {INTAKE_VERIFY_MESSAGES} from "./messages";
type Message={en:string;de:string;deOne?:string;grammar?:Record<string,Record<string,string>>;ownedListSlots?:readonly number[]};
const rows:readonly Message[]=INTAKE_VERIFY_MESSAGES;
const exact=new Map(rows.map(r=>[r.en,r.de]));
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const templates=rows.filter(r=>/\{\d+\}/.test(r.en)).map(r=>({...r,pattern:new RegExp('^'+r.en.split(/\{\d+\}/).map(escape).join('([\\s\\S]*?)')+'$')}));
export function intakeVerifyText<T>(value:T,locale:string):T{
 if(locale!=="de"||typeof value!=="string")return value;
 const result=exact.get(value.replace(/\s+/g,' ').trim());
 if(result!==undefined)return ((value.match(/^\s*/)?.[0]??'')+result+(value.match(/\s*$/)?.[0]??'')) as T;
 for(const row of templates){const match=value.match(row.pattern);if(!match)continue;
  if(row.grammar&&Object.entries(row.grammar).some(([i,rule])=>!Object.prototype.hasOwnProperty.call(rule,match[Number(i)+1])))return value;
  return (row.deOne&&Number(match[1])===1?row.deOne:row.de).replace(/\{(\d+)\}/g,(_token,index:string)=>{
   const arg=match[Number(index)+1]??'';if(row.grammar?.[index])return row.grammar[index][arg];
   return row.ownedListSlots?.includes(Number(index))?arg.split(', ').map(label=>intakeVerifyText(label,locale)).join(', '):arg;
  }) as T;
 }
 // The server composes its bounded matrix summary from these complete sentences.
 // Translate their wording; never rebuild statuses or decide a verification result.
 const parts=value.split(/(?<=\.) (?=(?:Any signal marked|This record does not by itself establish))/);
 if(parts.length>1)return parts.map(part=>intakeVerifyText(part,locale)).join(' ') as T;
 return casesText(value,locale);
}
export const intakeVerifyPlural=casesPlural;
