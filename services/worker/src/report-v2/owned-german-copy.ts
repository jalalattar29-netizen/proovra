/** Explicit display-producer boundary. Titles, names, excerpts, IDs, hashes and times never pass through it. */
import { createHash } from "node:crypto";
import { OutputVerificationError } from "../output-verification-error.js";
import { REVIEWED_GERMAN_REPORT_WORDS } from "./reviewed-german-words.generated.js";
const norm=(s:string)=>s.replace(/\s+/g," ").trim();
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const templateEntries=Object.entries(REVIEWED_GERMAN_REPORT_WORDS).filter(([en])=>/\{\d+\}/.test(en)&&en.replace(/\{\d+\}/g,"").trim().length>=16).sort((a,b)=>b[0].length-a[0].length);
const templates=templateEntries.map(([en,de])=>({de,pattern:new RegExp("^"+en.split(/\{\d+\}/).map(part=>escape(part).replace(/ +/g,"\\s+")).join("([\\s\\S]*?)")+"$")}));
const germanExact=new Set(Object.values(REVIEWED_GERMAN_REPORT_WORDS).filter(s=>!/[{]\d+[}]/.test(s)).map(norm));
const germanTemplates=templateEntries.map(([,de])=>new RegExp("^"+de.split(/\{\d+\}/).map(escape).join("[\\s\\S]*?")+"$"));
export function ownedReportText<T>(value:T):T {
 if(typeof value!=="string"||!value.trim())return value;
 const normalized=norm(value);if(germanExact.has(normalized)||germanTemplates.some(p=>p.test(normalized)))return value;
 const exact=REVIEWED_GERMAN_REPORT_WORDS[normalized];if(exact!==undefined)return exact as T;
 for(const row of templates){const match=value.match(row.pattern);if(match)return row.de.replace(/\{(\d+)\}/g,(_token,index:string)=>match[Number(index)+1]??"") as T;}
 if(/^[A-Z\d_./:+-]+$/.test(normalized))return value;
 const key=createHash('sha256').update(normalized).digest('hex').slice(0,16);
 throw new OutputVerificationError("REPORT_PDF_VERIFICATION_FAILED",[{check:"REPORT_LOCALE_COPY",detail:"Reviewed German report wording is missing ("+key+")."}]);
}
const reversed=new Map<string,string>();for(const [en,de] of Object.entries(REVIEWED_GERMAN_REPORT_WORDS))if(!/\{\d+\}/.test(en)&&!reversed.has(norm(de)))reversed.set(norm(de),en);
export function englishReportControlText(value:unknown):string {const text=typeof value==='string'?value:String(value??'');return reversed.get(norm(text))??text;}
export function ownedReportWordMap<T extends Readonly<Record<string,string>>>(value:T):T {return Object.fromEntries(Object.entries(value).map(([key,text])=>[key,ownedReportText(text)])) as T;}
export function ownedOtsPresentation<T>(value:T):T {if(!value||typeof value!=='object')return value;const out={...value} as Record<string,unknown>;for(const key of ['status','word','label','title','sentence','boundary'])if(typeof out[key]==='string')out[key]=ownedReportText(out[key]);return out as T;}
export function ownedTrustDecision<T>(value:T):T {if(!value||typeof value!=='object')return value;const input=value as {signals?:unknown};if(!Array.isArray(input.signals))return value;return {...value,signals:input.signals.map(signal=>({...signal,label:ownedReportText(signal.label),summary:ownedReportText(signal.summary),detail:ownedReportText(signal.detail)}))} as T;}
export function ownedReportStructureLabel(value:string):string {return value==='single'?'Einzelnes Beweismittel':value==='multipart'?'Mehrteiliges Beweismittel':value;}
