import {businessPlural} from "../business-copy/text";
import {ASSURANCE_MESSAGES} from "./messages";
const exact=new Map<string,string>(ASSURANCE_MESSAGES.map(r=>[r.en,r.de]));
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
type Message={en:string;de:string;deOne?:string};
const rows:readonly Message[]=ASSURANCE_MESSAGES;
// Bare connectors are not sentence templates. Match counters explicitly.
const templates=rows.filter(r=>/\{\d+\}/.test(r.en) && r.en !== "{0} of {1}" && r.en !== "{0} for {1}").slice().sort((a,b)=>b.en.replace(/\{\d+\}/g,'').length-a.en.replace(/\{\d+\}/g,'').length).map(r=>({...r,pattern:new RegExp('^'+r.en.split(/\{\d+\}/).map(escape).join('([\\s\\S]*?)')+'$')}));
export function assuranceText<T>(value:T,locale:string):T{
 if(locale!=="de"||typeof value!=="string")return value;
 const result=exact.get(value.replace(/\s+/g,' ').trim());
 if(result!==undefined)return ((value.match(/^\s*/)?.[0]??'')+result+(value.match(/\s*$/)?.[0]??'')) as T;
 const counter=value.match(/^(\s*\d[\d.,]*\s+)of(\s+\d[\d.,]*\s*)$/);
 if(counter)return (counter[1]+"von"+counter[2]) as T;
 for(const row of templates){const match=value.match(row.pattern);if(match)return (row.deOne&&Number(match[1])===1?row.deOne:row.de).replace(/\{(\d+)\}/g,(_token,index:string)=>match[Number(index)+1]??'') as T;}
 return value;
}
const extraNouns:Record<string,[string,string]>={"existing evidence record":["bestehendes Beweismittel","bestehende Beweismittel"],entry:["Eintrag","Einträge"],endpoint:["Endpunkt","Endpunkte"],workspace:["Arbeitsbereich","Arbeitsbereiche"],seat:["Platz","Plätze"],key:["Schlüssel","Schlüssel"],credential:["Zugangsinformation","Zugangsinformationen"],rule:["Regel","Regeln"],operation:["Vorgang","Vorgänge"],notification:["Benachrichtigung","Benachrichtigungen"],permission:["Berechtigung","Berechtigungen"],admin:["Administrator","Administratoren"],contact:["Kontakt","Kontakte"],purchase:["Kauf","Käufe"],team:["Team","Teams"],"evidence item":["Beweismittel","Beweismittel"],invitation:["Einladung","Einladungen"],template:["Vorlage","Vorlagen"],version:["Version","Versionen"],change:["Änderung","Änderungen"],problem:["Problem","Probleme"],field:["Feld","Felder"],choice:["Auswahlmöglichkeit","Auswahlmöglichkeiten"],frame:["Bild","Bilder"],track:["Spur","Spuren"],detection:["Erkennung","Erkennungen"],review:["Prüfung","Prüfungen"],request:["Anfrage","Anfragen"],sample:["Stichprobe","Stichproben"],member:["Mitglied","Mitglieder"],result:["Ergebnis","Ergebnisse"],credit:["Guthaben","Guthaben"]};
export function assurancePlural(noun:string,singular:boolean,locale:string):string{if(locale!=='de'&&noun==='entry')return singular?'entry':'entries';return locale==='de'&&extraNouns[noun]?extraNouns[noun][singular?0:1]:businessPlural(noun,singular,locale);}
