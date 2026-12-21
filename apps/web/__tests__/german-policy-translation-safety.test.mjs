import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const web=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const slugs=['abuse-reporting','accessibility','aup','data-retention','dmca','impressum','incident-response','law-enforcement','privacy-requests','refund-policy','support','toms','transparency'];
const read=(lang,slug)=>readFileSync(path.join(web,'content/legal',lang,slug+'.md'),'utf8').replace(/\r\n/g,'\n');
const numbers=s=>[...s.matchAll(/(?<![\w@])\d+(?:[.,:/-]\d+)*/g)].map(m=>m[0].replace(/[.,](?=\d{3}(?:\D|$))/g,'')).sort();
const urls=s=>[...s.matchAll(/https?:\/\/[^\s*)]+/g)].map(m=>m[0].replace(/[.,;:!?]+$/,'')).sort();
for(const slug of slugs)test('German '+slug+' preserves numerical duties, public destinations and technical identifiers',()=>{
 const en=read('en',slug),de=read('de-current',slug);
 assert.deepEqual(numbers(de),numbers(en),'Numerical duties, dates and section references must be conserved');
 assert.deepEqual(urls(de),urls(en),'Public URL destinations must remain unchanged');
 for(const token of ['PROOVRA','SHA-256','RFC 3161','OpenTimestamps','S3 Object Lock','COMPLIANCE','SEV-1','SEV-2','SEV-3','SEV-4','SCIM','SAML','MFA','TLS','DMCA','CSAM','WCAG'])if(en.includes(token))assert.ok(de.includes(token),'Missing technical identifier '+token);
 assert.ok(de.startsWith('# '));assert.ok(de.includes('Letzte Aktualisierung: '));assert.ok(!de.includes('Last Updated: '));
});
test('German retention preserves the eight-year minimum and the prohibition on shortening it',()=>{
 const de=read('de-current','data-retention');assert.ok(de.includes('2.920 Tage (acht Jahre)'));assert.ok(de.includes('niemals verkürzen'));assert.ok(de.includes('einschließlich PROOVRA'));assert.ok(de.includes('nicht endgültig gelöscht'));
});
test('German incident and support wording retains the notification and support limitations',()=>{
 const incident=read('de-current','incident-response'),support=read('de-current','support');assert.ok(incident.includes('72-Stunden-Frist'));assert.ok(incident.includes('außer wenn der Kunde PROOVRA hierzu angewiesen hat'));assert.ok(support.includes('keine garantierte Reaktions- oder Erledigungsfrist'));assert.ok(support.includes('keinen 24/7-Support'));assert.ok(support.includes('sofern dies nicht vertraglich vereinbart ist'));
});
