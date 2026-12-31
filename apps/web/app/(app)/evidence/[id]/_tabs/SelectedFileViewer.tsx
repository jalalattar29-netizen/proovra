"use client";
// Viewer styles are scoped in evidence-detail.css.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { apiFetch, isApiResponseError } from "../../../../../lib/api";
import { readOffice, readBoundedBytes } from "./office-preview";
import { PdfPages } from "./DocumentPreview";
import { officePreviewFormat, detectEvidenceAssetKind } from "@proovra/shared-evidence-presentation";
import type { EvidenceContentItem } from "../../lib/evidence-library-types";

export function viewableSource(item: EvidenceContentItem | null, base: string) {
  if (!item?.previewable || !item.viewUrl || item.artifactClass === "CAPTURE_MANIFEST" ||
      item.previewRole === "metadata_only" || item.previewRole === "download_only") return null;
  if (item.kind === "other" && !item.downloadable) return null;
  if (item.kind === "text") {
    const name = (item.originalFileName || item.label).trim();
    if (detectEvidenceAssetKind(item.mimeType) !== "text" ||
        (/\./.test(name) && !/\.(?:TXT|CSV|TSV|MD|MARKDOWN|JSON|XML|LOG)$/i.test(name))) return null;
  }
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
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let bytes = 0, content = "";
      let part = await reader.read();
      while (!part.done) {
        bytes += part.value.byteLength;
        if (bytes > 2097152) { await reader.cancel(); throw Error(); }
        content += decoder.decode(part.value, {stream:true});
        part = await reader.read();
      }
      content += decoder.decode();
      if (content.startsWith("PK\x03\x04") || Array.from(content.slice(0, 8192)).some(c =>
        c.charCodeAt(0) < 32 && !"\t\n\r".includes(c))) throw Error();
      return content;
    }
    void read().then(value=>{if(!abort.signal.aborted)setText(value);}).catch(()=>{
      if (!abort.signal.aborted) setText(de ? "Textvorschau nicht verfügbar. Unterstützt wird UTF-8-Text bis 2 MB." : "Text preview unavailable. Only UTF-8 text up to 2 MB is supported.");
    });
    return () => abort.abort();
  },[src,de]);
  return <pre className="evidence-detail-file-viewer__text">{text ?? (de ? "Wird geladen…" : "Loading…")}</pre>;
}

type Source = { src:string; format?:string; digest?:string|null; itemId:string };
type Props = Source & { de:boolean };

async function original(src:string, signal:AbortSignal) {
  const response = await fetch(src, { signal, credentials:"omit", referrerPolicy:"no-referrer", redirect:"error" });
  if (!response.ok || !response.body) throw Error("Source unavailable");
  return response.body;
}

async function loadPreview({src, format, digest, itemId}:Source, signal:AbortSignal) {
  if (!format) return readBoundedBytes(await original(src, signal), 64 * 1024 * 1024);
  const evidenceId = window.location.pathname.match(/^\/evidence\/([a-f0-9-]{36})\/?$/i)?.[1];
  if (evidenceId && digest && /^[a-f0-9]{64}$/i.test(digest)) {
    try {
      const result = await apiFetch(`/v1/evidence/${evidenceId}/office-preview`, {
        method:"POST", body:JSON.stringify({itemId}), signal
      }) as {sourceSha256:string; pdf:string};
      if (signal.aborted || result.sourceSha256 !== digest.toLowerCase() ||
          typeof result.pdf !== "string" || result.pdf.length > 22000000) throw Error("Preview rejected");
      const raw = atob(result.pdf);
      if (!raw.startsWith("%PDF-") || !raw.slice(-1024).includes("%%EOF")) throw Error("Invalid PDF");
      return Uint8Array.from(raw, c=>c.charCodeAt(0));
    } catch (error) {
      if (signal.aborted || !isApiResponseError(error) || error.code !== "OFFICE_PREVIEW_UNAVAILABLE") throw error;
    }
  }
  return readOffice(await original(src,signal),format);
}

function DocumentPreview({src,format,digest,itemId,de}:Props) {
  const [pdf,setPdf]=useState<Uint8Array|null>(null);
  const [fallback,setFallback]=useState<string|null>(null);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const abort=new AbortController();
    async function open(){
      await Promise.resolve();
      if (abort.signal.aborted) return;
      const data=await loadPreview({src,format,digest,itemId},abort.signal);
      if (abort.signal.aborted) return;
      if (typeof data==="string") {setFallback(data);return;}
      setPdf(data);
    }
    void open().catch(()=>{if(!abort.signal.aborted)setFallback("");});
    return ()=>abort.abort();
  },[src,format,digest,itemId,attempt]);
  if(fallback!==null) return <div>
    <p role="status">{fallback ? (de?"Schreibgeschützter Textauszug. Die Formatierung kann abweichen.":"Read-only text extract. Formatting may differ.") :
      (de?"Die Vorschau ist nicht verfügbar.":"Preview is unavailable.")}</p>
    <button className="app-secondary-action" type="button" onClick={()=>{setFallback(null);setAttempt(n=>n+1);}}>{de?"Erneut versuchen":"Retry preview"}</button>
    {fallback && <pre dir="auto" className="evidence-detail-file-viewer__text">{fallback}</pre>}
  </div>;
  if(!pdf)return <p role="status">{de?"Vorschau wird geladen…":"Loading preview…"}</p>;
  return <PdfPages bytes={pdf} office={!!format} de={de}/>;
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
  if (item && !src && (item.kind === "other" || item.kind === "text") && item.downloadable && item.previewRole !== "metadata_only" && item.artifactClass !== "CAPTURE_MANIFEST") {
    body = <p role="status">{de ? "Keine Vorschau verfügbar. Sie können das Original separat herunterladen." : "No preview available. You can download the original separately."}</p>;
  }
  if (recording) body = recording;
  else if (item && src && !failed) {
    const onError = () => setFailed(true);
    const format = officePreviewFormat(item.mimeType, item.originalFileName || item.label);
    if (format && item.kind === "other" && item.downloadable) {
      body = <DocumentPreview key={item.id + src + (item.sha256 ?? "")} itemId={item.id} digest={item.sha256} src={src} format={format} de={de}/>;
    } else switch (item.kind) {
      case "image": body = <img alt={label} className="evidence-detail-file-viewer__media" src={src} onError={onError} referrerPolicy="no-referrer" />; break;
      case "video": body = <video controls playsInline className="evidence-detail-file-viewer__media" src={src} onError={onError} />; break;
      case "audio": body = <audio controls className="evidence-detail-file-viewer__audio" src={src} onError={onError} />; break;
      case "pdf": body = <DocumentPreview key={item.id + src} src={src} itemId={item.id} de={de}/>; break;
      case "text": body = <PlainText key={src} src={src} de={de}/>; break;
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
