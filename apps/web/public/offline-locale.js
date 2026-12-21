/* global document, navigator */
/* Static offline chrome only. Reads the existing locale cookie; no network, storage writes or evidence actions. */
(function () {
  var selected = null;
  try { document.cookie.split(';').some(function (entry) { var parts=entry.trim().split('=');if(parts[0]!=='proovra-locale')return false;selected=decodeURIComponent(parts.slice(1).join('='));return true; }); } catch (_) { /* Cookie access or decoding can fail; retain browser-locale fallback. */ }
  var language=selected ? (selected==='de'?'de':'en') : (/^de(?:-|$)/i.test((navigator.languages&&navigator.languages[0])||navigator.language||'')?'de':'en');
  if(language!=='de')return;
  var copy={title:'Sie sind offline',connection:'PROOVRA benötigt eine Verbindung, um diese Seite zu öffnen. Beweismittel werden ausschließlich auf dem Server abgeschlossen und signiert. Während Sie offline sind, kann nichts hochgeladen oder abgeschlossen werden.',resume:'Wenn Sie gerade eine Erfassung durchgeführt haben, kehren Sie zur Erfassungsseite zurück, sobald Sie wieder online sind. Materialien in einem geöffneten Erfassungstab bleiben in diesem Tab. Abschließen und signieren setzt denselben Datensatz fort, sobald die Verbindung wieder verfügbar ist.',retry:'Erneut versuchen'};
  document.documentElement.lang='de';document.documentElement.dir='ltr';document.title='Offline | PROOVRA';
  Object.keys(copy).forEach(function (key) {var element=document.querySelector('[data-offline-copy="'+key+'"]');if(element)element.textContent=copy[key];});
}());
