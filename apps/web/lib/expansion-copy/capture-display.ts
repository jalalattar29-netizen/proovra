import {COLLECTION_PLAN_TEMPLATES} from "../../app/(app)/capture/_lib/templates";
import type {CollectionPlanTemplate} from "../../app/(app)/capture/_lib/types";
import {expansionText} from "./text";
/** A display-only clone of an unchanged built-in template; custom or edited templates retain every byte. */
export function captureDisplayPlan<T extends CollectionPlanTemplate|undefined>(plan:T,locale:string):T{
 if(locale!=='de'||!plan)return plan;
 const builtIn=COLLECTION_PLAN_TEMPLATES.find(p=>p.id===plan.id);
 const content=(p:CollectionPlanTemplate)=>JSON.stringify({name:p.name,description:p.description,steps:p.steps.map(s=>({id:s.id,title:s.title,description:s.description,purposeLabel:s.purposeLabel}))});
 if(!builtIn||content(plan)!==content(builtIn))return plan;
 return {...plan,name:expansionText(plan.name,locale),description:expansionText(plan.description,locale),steps:plan.steps.map(s=>({...s,title:expansionText(s.title,locale),description:expansionText(s.description,locale),purposeLabel:expansionText(s.purposeLabel,locale)}))} as T;
}

import {screenRecordingSourceLabel,type ScreenRecordingFacts} from "../../app/(app)/capture/_hooks/useCaptureScreenRecorder";
/** Localized explanation only; never used as the stored source label. */
export function screenDisplayFacts(facts:ScreenRecordingFacts,locale:string):string{
 if(locale!=='de')return screenRecordingSourceLabel(facts);
 const surface=facts.displaySurface==='monitor'?'gesamter Bildschirm':facts.displaySurface==='window'?'Fenster':facts.displaySurface==='browser'?'Browsertab':facts.displaySurface?'unbekannte Fläche':'Fläche nicht gemeldet';
 const parts=['Browser-Bildschirmaufnahme',surface+' (vom Browser gemeldet)',facts.audioIncluded?'mit Audio':'ohne Audio'];
 if(facts.endedByBrowser)parts.push('vom Browser beendet');if(facts.pauseCount>0)parts.push(facts.pauseCount.toLocaleString('de-DE')+'-mal pausiert');return parts.join(' · ');
}
