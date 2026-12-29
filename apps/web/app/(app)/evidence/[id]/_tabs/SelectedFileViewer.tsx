"use client";
// Viewer styles are scoped in evidence-detail.css.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { EvidenceContentItem } from "../../lib/evidence-library-types";

export function viewableSource(item: EvidenceContentItem | null, base: string) {
  if (!item?.previewable || !item.viewUrl || item.artifactClass === "CAPTURE_MANIFEST" ||
      item.previewRole === "metadata_only" || item.previewRole === "download_only") return null;
  try {
    const url = new URL(item.viewUrl, base);
    if (url.username || url.password) return null;
    if (url.protocol !== "https:" && !(url.protocol === "http:" && url.origin === new URL(base).origin)) return null;
    return url.href;
  } catch { return null; }
}

function PlainText({ src, de }: {src:string;de:boolean}) {
  const [text,setText] = useState<string | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    async function read() {
      const response = await fetch(src, { signal:abort.signal, credentials:"omit", referrerPolicy:"no-referrer" });
      if (!response.ok || !response.body) throw Error();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0, content = "";
      let part = await reader.read();
      while (!part.done) {
        bytes += part.value.byteLength;
        if (bytes > 2097152) { await reader.cancel(); throw Error(); }
        content += decoder.decode(part.value, {stream:true});
        part = await reader.read();
      }
      return content + decoder.decode();
    }
    void read().then(value=>{if(!abort.signal.aborted)setText(value);}).catch(()=>{
      if (!abort.signal.aborted) setText(de ? "Text nicht verfügbar. Die Vorschau ist auf 2 MB begrenzt." : "Text unavailable. Preview is limited to 2 MB.");
    });
    return () => abort.abort();
  },[src,de]);
  return <pre className="evidence-detail-file-viewer__text">{text ?? (de ? "Wird geladen…" : "Loading…")}</pre>;
}

export function SelectedFileViewer({item, de, recording, close}:{
  item: EvidenceContentItem | null; de:boolean; recording: ReactNode; close:()=>void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [failed,setFailed] = useState(false);
  useEffect(()=>{
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return ()=>{ if(dialog?.open)dialog.close(); };
  },[]);
  const src = viewableSource(item, window.location.href);
  const label = item?.originalFileName || item?.label || (de ? "Datei" : "File");
  const unavailable = <p role="status">{de ? "Diese Datei kann hier nicht angezeigt werden. Prüfen Sie Ihre Zugriffsrechte oder verwenden Sie die separate Download-Funktion, sofern verfügbar." : "This file cannot be displayed here. Check your access or use the separate download action if available."}</p>;
  let body: ReactNode = unavailable;
  if (recording) body = recording;
  else if (item && src && !failed) {
    const onError = () => setFailed(true);
    switch (item.kind) {
      case "image": body = <img alt={label} className="evidence-detail-file-viewer__media" src={src} onError={onError} referrerPolicy="no-referrer" />; break;
      case "video": body = <video controls playsInline className="evidence-detail-file-viewer__media" src={src} onError={onError} />; break;
      case "audio": body = <audio controls className="evidence-detail-file-viewer__audio" src={src} onError={onError} />; break;
      case "pdf": body = <iframe title={label} referrerPolicy="no-referrer" className="evidence-detail-file-viewer__media" src={src} onError={onError} />; break;
      case "text": body = <PlainText src={src} de={de}/>; break;
    }
  }
  return <dialog ref={ref} aria-label={label} onCancel={e=>{e.preventDefault();close();}} data-selected-file-viewer
    className="evidence-detail-file-viewer__dialog">
    <div className="evidence-detail-file-viewer__layout">
      <div className="evidence-detail-file-viewer__header">
        <strong title={label} className="evidence-detail-file-viewer__label">{label}</strong>
        <button type="button" className="app-secondary-action" onClick={close}>{de ? "Zurück zum Beweismittel" : "Back to evidence"}</button>
      </div>
      <div className="evidence-detail-file-viewer__body">{body}</div>
    </div>
  </dialog>;
}
