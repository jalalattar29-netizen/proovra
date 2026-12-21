"use client";
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {useOptionalLocale} from '../../lib/locale-context';
export function CanonicalLegalTranslation({slug,lastUpdated,sourceSha256,original,german}:{slug:string;lastUpdated?:string;sourceSha256?:string;original:ReactNode;german?:ReactNode}){
 const locale=useOptionalLocale(),root=useRef<HTMLDivElement>(null),[selection,setSelection]=useState<{key:string;language:'en'|'de'}|null>(null),key=slug+':'+locale;
 const language=selection?.key===key?selection.language:(locale==='de'&&german?'de':'en');
 useEffect(()=>{root.current?.dispatchEvent(new CustomEvent('proovra:legal-document-language-changed',{bubbles:true}));},[language,slug]);
 return <div ref={root} data-canonical-legal-translation data-source-sha256={sourceSha256}>
  {german?<div className="mb-6 rounded-xl border border-slate-200 p-4 text-sm" lang={locale==='de'?'de':'en'}>
   <p>{locale==='de'?`Deutsche Übersetzung der englischen Originalfassung vom ${lastUpdated}. Die Quelle für Richtlinienversionen und Zustimmungsnachweise bleibt unverändert.`:`German translation of the English source dated ${lastUpdated}. The source for policy revisions and acceptance records remains unchanged.`}</p>
   <div role="group" aria-label={locale==='de'?'Dokumentsprache':'Document language'} className="mt-3 flex flex-wrap gap-2">
    <button type="button" className="app-secondary-action" aria-pressed={language==='de'} onClick={()=>setSelection({key,language:'de'})}>Deutsch</button>
    <button type="button" className="app-secondary-action" aria-pressed={language==='en'} onClick={()=>setSelection({key,language:'en'})}>English (original)</button>
   </div>
  </div>:locale==='de'?<p lang="de" className="mb-6 rounded-xl border border-slate-200 p-4 text-sm" data-legal-english-fallback>Für diese aktuelle Dokumentfassung ist keine deutsche Übersetzung verfügbar. Die englische Originalfassung wird angezeigt.</p>:null}
  <div lang={language} data-legal-selected-language={language} style={{overflowWrap:'anywhere'}}>{language==='de'?german:original}</div>
 </div>;
}
export function LegalBackLabel(){return <>{useOptionalLocale()==='de'?'Zurück zum Trust Center':'Back to Trust Center'}</>;}
