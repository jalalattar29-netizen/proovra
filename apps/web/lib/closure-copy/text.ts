import {CLOSURE_MESSAGES} from "./messages";
const exact=new Map<string,string>(CLOSURE_MESSAGES.map(r=>[r.en,r.de]));
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
type Message={en:string;de:string;deOne?:string;grammar?:Readonly<Record<string,Readonly<Record<string,string>>>>};
const rows:readonly Message[]=CLOSURE_MESSAGES;
const templates=rows.filter(r=>/\{\d+\}/.test(r.en)).slice().sort((a,b)=>b.en.replace(/\{\d+\}/g,'').length-a.en.replace(/\{\d+\}/g,'').length).map(r=>({...r,pattern:new RegExp('^'+r.en.split(/\{\d+\}/).map(escape).join('([\\s\\S]*?)')+'$')}));
export function closureText<T>(value:T,locale:string):T{
 if(locale!=="de"||typeof value!=="string")return value;
 if(value==="Type ")return "Geben Sie " as T;
 if(value===" to confirm")return " zur Bestätigung ein" as T;
 if(value===" to confirm.")return " zur Bestätigung ein." as T;
 const result=exact.get(value.replace(/\s+/g,' ').trim());
 if(result!==undefined)return ((value.match(/^\s*/)?.[0]??'')+result+(value.match(/\s*$/)?.[0]??'')) as T;
 for(const row of templates){const match=value.match(row.pattern);if(match)return (row.deOne&&Number(match[1])===1?row.deOne:row.de).replace(/\{(\d+)\}/g,(_token,index:string)=>{const value=match[Number(index)+1]??'';return row.grammar?.[index]?.[value]??value;}) as T;}
 return value;
}
