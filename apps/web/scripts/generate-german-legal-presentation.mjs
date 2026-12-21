import {readFileSync,readdirSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const web=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),dir=path.join(web,'content/legal/de-current'),out=path.join(web,'lib/legal-presentation'),check=process.argv.includes('--check'),meta=JSON.parse(readFileSync(path.join(dir,'presentation.json'),'utf8'));
const normalized=p=>readFileSync(p,'utf8').replace(/\r\n/g,'\n'),sha=s=>createHash('sha256').update(s).digest('hex');
const records={},index={};
function structure(s){return {headings:[...s.matchAll(/^(#{1,6}) (.*)$/gm)].map(m=>m[1]+':'+(m[2].match(/^\d+/)?.[0]||'')),bullets:(s.match(/^- /gm)||[]).length,ordered:[...s.matchAll(/^(\d+)\. /gm)].map(m=>m[1]),tables:s.split('\n').filter(l=>l.startsWith('|')).map(l=>l.split('|').length),destinations:[...s.matchAll(/\]\(([^)]+)\)|[\w.+-]+@[\w.-]+\.[A-Za-z]+/g)].map(m=>m[1]||m[0]).sort()};}
for(const slug of Object.keys(meta).sort()){
 const source=normalized(path.join(web,'content/legal/en',slug+'.md')),markdown=normalized(path.join(dir,slug+'.md')),lastUpdated=source.match(/^Last Updated: (\d{4}-\d{2}-\d{2})$/m)?.[1];
 if(meta[slug].sourceSha256!==sha(source))throw Error('English source changed; explicitly review and rebind the authored German translation: '+slug);
 if(!lastUpdated||!markdown.includes('Letzte Aktualisierung: '+lastUpdated)||JSON.stringify(structure(source))!==JSON.stringify(structure(markdown)))throw Error('Document structure, revision or link drift: '+slug);
 if(!meta[slug].title.includes(meta[slug].highlight))throw Error('Invalid title highlight: '+slug);
 records[slug]={sourceSha256:sha(source),translationSha256:sha(markdown),lastUpdated,markdown};index[slug]={...meta[slug],sourceSha256:sha(source),translationSha256:sha(markdown),lastUpdated};
}
const actual=readdirSync(dir).filter(f=>f.endsWith('.md')).map(f=>f.slice(0,-3)).sort();if(JSON.stringify(actual)!==JSON.stringify(Object.keys(meta).sort()))throw Error('Translation registry differs from files');
mkdirSync(out,{recursive:true});for(const [file,value]of [['corpus.generated.ts',records],['index.generated.ts',index]]){const name=file.startsWith('corpus')?'GERMAN_LEGAL_PRESENTATIONS':'GERMAN_LEGAL_INDEX',text='/** Generated display translations. Canonical English legal text and acceptance revisions are unchanged. */\nexport const '+name+' = '+JSON.stringify(value,null,2)+' as const;\n';if(check){if(normalized(path.join(out,file))!==text)throw Error('Stale generated presentation: '+file);}else writeFileSync(path.join(out,file),text);}
const availability='/** Generated list only; no document bodies in the global locale bundle. */\nexport const GERMAN_LEGAL_SLUGS = '+JSON.stringify(Object.keys(meta).sort())+' as readonly string[];\n';if(check){if(normalized(path.join(out,'availability.generated.ts'))!==availability)throw Error('Stale availability list');}else writeFileSync(path.join(out,'availability.generated.ts'),availability);
console.log('GERMAN_CURRENT_LEGAL_PRESENTATIONS='+Object.keys(records).length);console.log('CANONICAL_CORPUS_AND_ACCEPTANCE_UNCHANGED');
