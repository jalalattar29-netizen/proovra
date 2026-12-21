import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
const script=readFileSync(new URL('../public/offline-locale.js',import.meta.url),'utf8');
function execute(cookie,language){const elements=new Map(['title','connection','resume','retry'].map(k=>[k,{textContent:'original '+k}])),document={cookie,documentElement:{lang:'en',dir:'ltr'},title:'Offline | PROOVRA',querySelector:s=>elements.get(s.match(/"(.*?)"/)[1])},navigator={language,languages:[language]};vm.runInNewContext(script,{document,navigator});return{document,elements};}
test('manual German cookie wins over English device language without storage writes',()=>{const r=execute('proovra-locale=de; proovra-locale-mode=manual','en-GB');assert.equal(r.document.documentElement.lang,'de');assert.equal(r.elements.get('title').textContent,'Sie sind offline');assert.match(r.elements.get('connection').textContent,/ausschließlich auf dem Server/);assert.match(r.elements.get('resume').textContent,/demselben Datensatz|denselben Datensatz/);assert.equal(r.document.cookie,'proovra-locale=de; proovra-locale-mode=manual');});
test('manual English cookie wins over German device language',()=>{const r=execute('proovra-locale=en','de-DE');assert.equal(r.document.documentElement.lang,'en');assert.equal(r.elements.get('title').textContent,'original title');});
test('without a persisted locale, device German is read in memory only',()=>{const r=execute('','de-DE');assert.equal(r.document.documentElement.lang,'de');assert.equal(r.document.cookie,'');});
test('untranslated selected language keeps the existing English fallback',()=>{const r=execute('proovra-locale=ar','de-DE');assert.equal(r.document.documentElement.lang,'en');});
test('the formatter never adds network or storage actions',()=>{assert.doesNotMatch(script,/\bfetch\s*\(|localStorage|sessionStorage|setItem|document\.cookie\s*=/);const html=readFileSync(new URL('../public/offline.html',import.meta.url),'utf8');assert.match(html,/src="\/offline-locale\.js"/);assert.match(html,/href="\/home"/);assert.match(html,/nothing can be uploaded or sealed while you are offline/);});
