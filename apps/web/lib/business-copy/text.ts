import {evidenceText,evidencePlural} from "../evidence-copy/text";
import {BUSINESS_MESSAGES} from "./messages";
const exact=new Map<string,string>(BUSINESS_MESSAGES.map(r=>[r.en,r.de]));
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
type Message={en:string;de:string;deOne?:string};
const rows:readonly Message[]=BUSINESS_MESSAGES;
const templates=rows.filter(r=>/\{\d+\}/.test(r.en)).slice().sort((a,b)=>b.en.replace(/\{\d+\}/g,'').length-a.en.replace(/\{\d+\}/g,'').length).map(r=>({...r,pattern:new RegExp('^'+r.en.split(/\{\d+\}/).map(escape).join('([\\s\\S]*?)')+'$')}));
export function businessText<T>(value:T,locale:string):T{
 if(locale!=="de"||typeof value!=="string")return value;
 const result=exact.get(value.replace(/\s+/g,' ').trim());
 if(result!==undefined)return ((value.match(/^\s*/)?.[0]??'')+result+(value.match(/\s*$/)?.[0]??'')) as T;
 for(const row of templates){const match=value.match(row.pattern);if(match)return (row.deOne&&Number(match[1])===1?row.deOne:row.de).replace(/\{(\d+)\}/g,(_token,index:string)=>match[Number(index)+1]??'') as T;}
 return evidenceText(value,locale);
}
const extraNouns:Record<string,[string,string]>={"existing evidence record":["bestehendes Beweismittel","bestehende Beweismittel"],entry:["Eintrag","Einträge"],endpoint:["Endpunkt","Endpunkte"],workspace:["Arbeitsbereich","Arbeitsbereiche"],seat:["Platz","Plätze"],key:["Schlüssel","Schlüssel"],credential:["Zugangsinformation","Zugangsinformationen"],rule:["Regel","Regeln"],operation:["Vorgang","Vorgänge"],notification:["Benachrichtigung","Benachrichtigungen"],permission:["Berechtigung","Berechtigungen"],admin:["Administrator","Administratoren"],contact:["Kontakt","Kontakte"],purchase:["Kauf","Käufe"],team:["Team","Teams"],"evidence item":["Beweismittel","Beweismittel"],invitation:["Einladung","Einladungen"],template:["Vorlage","Vorlagen"],version:["Version","Versionen"],change:["Änderung","Änderungen"],problem:["Problem","Probleme"],field:["Feld","Felder"],choice:["Auswahlmöglichkeit","Auswahlmöglichkeiten"],frame:["Bild","Bilder"],track:["Spur","Spuren"],detection:["Erkennung","Erkennungen"],review:["Prüfung","Prüfungen"],request:["Anfrage","Anfragen"],sample:["Stichprobe","Stichproben"],member:["Mitglied","Mitglieder"],result:["Ergebnis","Ergebnisse"],credit:["Guthaben","Guthaben"]};
export function businessPlural(noun:string,singular:boolean,locale:string):string{if(locale!=='de'&&noun==='entry')return singular?'entry':'entries';return locale==='de'&&extraNouns[noun]?extraNouns[noun][singular?0:1]:evidencePlural(noun,singular,locale);}
