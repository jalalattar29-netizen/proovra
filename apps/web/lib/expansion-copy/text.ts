import {accountText} from "../account-copy/text";
import {homeMarketingText} from "../marketing/home-copy";
import {EXPANSION_MESSAGES} from "./messages";
type Row={id:number;en:string;de:string;deOne?:string;grammar?:Record<string,Record<string,string>>;ownedSlots?:readonly number[]};
const rows:readonly Row[]=EXPANSION_MESSAGES;
const german=new Map(rows.map(r=>[r.en,r.de]));
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
// Bare connectors are not sentence templates. Match counters explicitly.
const templates=rows.filter(r=>/\{\d+\}/.test(r.en) && r.en !== "{0} of {1}" && r.en !== "{0} for {1}").map(r=>({...r,pattern:new RegExp('^'+r.en.split(/\{\d+\}/).map(escape).join('([\\s\\S]*?)')+'$')}));
export function expansionText<T>(value:T,locale:string):T{
 if(locale!=='de'||typeof value!=='string')return value;
 const normalized=value.replace(/\s+/g,' ').trim(),exact=german.get(normalized);
 if(exact!==undefined)return ((value.match(/^\s*/)?.[0]??'')+exact+(value.match(/\s*$/)?.[0]??'')) as T;
 const counter=value.match(/^(\s*\d[\d.,]*\s+)of(\s+\d[\d.,]*\s*)$/);
 if(counter)return (counter[1]+"von"+counter[2]) as T;
 for(const row of templates){const m=value.match(row.pattern);if(!m)continue;const args=m.slice(1);
  if(row.grammar&&Object.entries(row.grammar).some(([i,rule])=>!Object.prototype.hasOwnProperty.call(rule,args[Number(i)])))continue;
  const de=row.deOne&&Number(args[0])===1?row.deOne:row.de;
  return de.replace(/\{(\d+)\}/g,(_token,i:string)=>{const index=Number(i),arg=args[index]??'';if(row.grammar?.[i])return row.grammar[i][arg];return row.ownedSlots?.includes(index)?expansionText(arg,locale):arg;}) as T;
 }
 return homeMarketingText(accountText(value,locale),locale);
}
const nouns:Record<string,[string,string]>={item:['Element','Elemente'],record:['Datensatz','Datensätze'],file:['Datei','Dateien'],report:['Bericht','Berichte'],case:['Fall','Fälle'],submission:['Einreichung','Einreichungen'],material:['Material','Materialien'],event:['Ereignis','Ereignisse'],warning:['Warnung','Warnungen'],draft:['Entwurf','Entwürfe'],link:['Link','Links'],failure:['Fehler','Fehler'],proof:['Nachweis','Nachweise'],package:['Paket','Pakete']};
export function expansionPlural(noun:string,singular:boolean,locale:string):string{return locale==='de'&&nouns[noun]?nouns[noun][singular?0:1]:noun+(singular?'':'s');}
