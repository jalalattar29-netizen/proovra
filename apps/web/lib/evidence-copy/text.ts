import {intakeVerifyText,intakeVerifyPlural} from "../intake-verify-copy/text";
import {EVIDENCE_MESSAGES} from "./messages";
const exact=new Map<string,string>(EVIDENCE_MESSAGES.map(r=>[r.en,r.de]));
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
type Message={en:string;de:string;deOne?:string};
const rows:readonly Message[]=EVIDENCE_MESSAGES;
const templates=rows.filter(r=>/\{\d+\}/.test(r.en)).slice().sort((a,b)=>b.en.replace(/\{\d+\}/g,'').length-a.en.replace(/\{\d+\}/g,'').length).map(r=>({...r,pattern:new RegExp('^'+r.en.split(/\{\d+\}/).map(escape).join('([\\s\\S]*?)')+'$')}));
export function evidenceText<T>(value:T,locale:string):T{
 if(locale!=="de"||typeof value!=="string")return value;
 const result=exact.get(value.replace(/\s+/g,' ').trim());
 if(result!==undefined)return ((value.match(/^\s*/)?.[0]??'')+result+(value.match(/\s*$/)?.[0]??'')) as T;
 if(/^Multipart package · |^Available · Version |^The proof names Bitcoin block |^\d+ (?:events?|parts?)$/.test(value)) {
   const translated = evidenceStatus(value,locale);
   if(translated!==value)return translated as T;
 }
 for(const row of templates){const match=value.match(row.pattern);if(match)return (row.deOne&&Number(match[1])===1?row.deOne:row.de).replace(/\{(\d+)\}/g,(_token,index:string)=>match[Number(index)+1]??'') as T;}
 return intakeVerifyText(value,locale);
}
const extraNouns:Record<string,[string,string]>={"evidence item":["Beweismittel","Beweismittel"],invitation:["Einladung","Einladungen"],template:["Vorlage","Vorlagen"],version:["Version","Versionen"],change:["Änderung","Änderungen"],problem:["Problem","Probleme"],field:["Feld","Felder"],choice:["Auswahlmöglichkeit","Auswahlmöglichkeiten"],frame:["Bild","Bilder"],track:["Spur","Spuren"],detection:["Erkennung","Erkennungen"],review:["Prüfung","Prüfungen"],request:["Anfrage","Anfragen"],sample:["Stichprobe","Stichproben"],member:["Mitglied","Mitglieder"],result:["Ergebnis","Ergebnisse"],credit:["Guthaben","Guthaben"]};
export function evidencePlural(noun:string,singular:boolean,locale:string):string{return locale==='de'&&extraNouns[noun]?extraNouns[noun][singular?0:1]:intakeVerifyPlural(noun,singular,locale);}

export function evidenceStatus(value:string,locale:string):string {
 if(locale!=="de")return value;
 const known=exact.get(value);
 if(known!==undefined)return known;
 const counted = value
   .replace(/^Multipart package · (\d+) items?$/, (_, n) => "Mehrteiliges Paket · " + n + (n === "1" ? " Element" : " Elemente"))
   .replace(/^Available · Version (\d+)$/, "Verfügbar · Version $1")
   .replace(/^The proof names Bitcoin block (\d+); PROOVRA has not checked it against the Bitcoin main chain\.$/, "Der Nachweis nennt Bitcoin-Block $1. PROOVRA hat ihn nicht mit der Bitcoin-Hauptkette abgeglichen.")
   .replace(/^(\d+) events?$/, (_, n) => n + (n === "1" ? " Ereignis" : " Ereignisse"))
   .replace(/^(\d+) parts?$/, (_, n) => n + (n === "1" ? " Teil" : " Teile"));
 return counted;
}
