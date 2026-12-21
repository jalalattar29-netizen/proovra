import {describe,it,expect} from 'vitest';
import * as fs from 'node:fs';
import * as ts from 'typescript';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
function load(file: string){const module={exports:{} as {renderEmailShell:(p:Record<string,unknown>)=>string}},exports=module.exports;const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const forbidden=()=>{throw Error('Transport must not run while rendering')};const req=(name:string)=>{
 if(name==='@proovra/shared-runtime')return{AMBIGUOUS_ERROR_CODE:'ambiguous',deliverEmail:forbidden,mintEmailIdempotencyKey:forbidden,registerEmailApiKeyResolver:()=>{},registerEmailIdempotencySecretResolver:()=>{},resolveEmailTransportProvider:forbidden};
 if(name.includes('observability/otel'))return{PROOVRA_SPAN_NAMES:{},withProovraSpan:forbidden};
 if(name==='@proovra/shared')return{absoluteInternalUrl:forbidden,internalNavPath:forbidden};
 if(name.includes('runtime-secrets'))return{MIGRATED_SECRETS:[],getSecret:forbidden};
 throw Error('Unexpected dependency '+name);
};new Function('require','exports','module','process',code)(req,exports,module,{env:{}});return module.exports;}
const input={"title": "Title <&>", "preheader": "Preheader <&>", "bodyHtml": "<p>Original <em>owned</em> body</p>", "ctaText": "Original <&> action", "ctaUrl": "https://app.example.test/a?token=KEEP&x=1", "secondaryText": "Original <&> footer", "secondaryLinks": [{"label": "Original <&> label", "url": "https://app.example.test/second?key=KEEP"}]};
const shell=()=>load(fileURLToPath(new URL('../src/services/email.service.ts',import.meta.url)));
describe('notification mail shell keeps transport and original content intact',()=>{
 it('retains the exact original English HTML',()=>{const html=shell().renderEmailShell(input).replace(/© \d{4}/g,'© YEAR');expect(createHash('sha256').update(html).digest('hex')).toBe('e8c50eadacc00b637dec526adeb3a4d45f3b24c451013d6410b9349597b59e07');});
 it('uses German document language and footer labels while retaining links and customer content',()=>{const en=shell().renderEmailShell(input),de=shell().renderEmailShell({...input,locale:'de'});expect(de).toContain('<html lang="de">');expect(de).toContain('Datenschutzerklärung');expect(de).toContain('Nutzungsbedingungen');expect(de).toContain('Alle Rechte vorbehalten.');expect(de).toContain('Diese Nachricht wurde im Zusammenhang');expect(de).not.toContain('This message was sent for');expect(de).toContain('Falls die Schaltfläche nicht funktioniert');expect(de).not.toContain('If the button does not work');expect(de).toContain('Original &lt;&amp;&gt; action');const hrefs=(s:string)=>[...s.matchAll(/href="([^"]*)"/g)].map(m=>m[1]);expect(hrefs(de)).toEqual(hrefs(en));expect(de).toContain(input.bodyHtml);});
});
