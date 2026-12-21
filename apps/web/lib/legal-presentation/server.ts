import {createHash} from 'node:crypto';
import {GERMAN_LEGAL_PRESENTATIONS} from './corpus.generated';
import {GERMAN_LEGAL_INDEX} from './index.generated';
/** A translation is selectable only for the exact canonical source it translates. */
export function germanLegalPresentation(slug:string,canonicalMarkdown:string){
 if(!Object.prototype.hasOwnProperty.call(GERMAN_LEGAL_PRESENTATIONS,slug))return null;
 const key=slug as keyof typeof GERMAN_LEGAL_PRESENTATIONS,entry=GERMAN_LEGAL_PRESENTATIONS[key];
 const digest=createHash('sha256').update(canonicalMarkdown.replace(/\r\n/g,'\n')).digest('hex');
 return digest===entry.sourceSha256?{...entry,presentation:GERMAN_LEGAL_INDEX[key]}:null;
}
