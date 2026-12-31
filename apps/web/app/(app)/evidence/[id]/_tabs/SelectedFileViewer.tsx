"use client";
// Viewer styles are scoped in evidence-detail.css.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { apiFetch, isApiResponseError } from "../../../../../lib/api";
import { readOffice } from "./office-preview";
import { officePreviewFormat, detectEvidenceAssetKind } from "@proovra/shared-evidence-presentation";
import type { EvidenceContentItem } from "../../lib/evidence-library-types";

export function viewableSource(item: EvidenceContentItem | null, base: string) {
  if (!item?.previewable || !item.viewUrl || item.artifactClass === "CAPTURE_MANIFEST" ||
      item.previewRole === "metadata_only" || item.previewRole === "download_only") return null;
  if (item.kind === "other" && !item.downloadable) return null;
  if (item.kind === "text") {
    const name = (item.originalFileName || item.label).trim();
    if (detectEvidenceAssetKind(item.mimeType) !== "text" ||
        (/\./.test(name) && !/\.(?:txt|csv|tsv|md|markdown|json|xml|log)$/i.test(name))) return null;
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

function OfficeContent({ src, format, de, digest, itemId }: {itemId:string;src:string;format:string;de:boolean;digest?:string|null}) {
  const [url,setUrl] = useState<string | null>(null);
  const [value,setValue] = useState<string | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    let previewUrl = "";
    async function load() {
      const evidenceId = window.location.pathname.match(/\/evidence\/([a-f0-9-]{36})\/?$/i)?.[1];
      if (navigator.pdfViewerEnabled && evidenceId && digest && /^[a-f0-9]{64}$/i.test(digest)) {
        try {
          const preview = await apiFetch(`/v1/evidence/${evidenceId}/office-preview`,{
            method:"POST",body:JSON.stringify({itemId})
          }) as {sourceSha256:string;pdf:string};
          if (abort.signal.aborted) return "";
          if (preview.sourceSha256 !== digest.toLowerCase() || typeof preview.pdf !== "string" ||
              preview.pdf.length > 22000000) throw Error();
          const raw = atob(preview.pdf);
          if (!raw.startsWith("%PDF-") || !raw.slice(-1024).includes("%%EOF")) throw Error();
          const bytes = new Uint8Array(raw.length);
          for (let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
          previewUrl=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));
          setUrl(previewUrl);
          return "";
        } catch (error) {
          if (abort.signal.aborted || !isApiResponseError(error) || error.code !== "OFFICE_PREVIEW_UNAVAILABLE") throw error;
        }
      }
      const response = await fetch(src, { signal:abort.signal, credentials:"omit", referrerPolicy:"no-referrer", redirect:"error" });
      if (!response.ok || !response.body) throw Error();
      return readOffice(response.body, format);
    }
    void load().then(text => {if (!abort.signal.aborted) setValue(text);})
      .catch(() => {if (!abort.signal.aborted) setValue("");});
    return () => {
      abort.abort();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  },[src,format,digest,itemId]);
  if (url) return <div className="evidence-detail-file-viewer__office">
    <small>{de ? "Schreibgeschützte Vorschau · Darstellung kann vom Original abweichen." : "Read-only preview · Rendering may differ from the original."}</small>
    <iframe title={de ? "PDF-Vorschau" : "PDF preview"} referrerPolicy="no-referrer"
      className="evidence-detail-file-viewer__office-frame" src={url}/>
  </div>;
  if (value === null) return <p role="status">{de ? "Vorschau wird geladen…" : "Loading preview…"}</p>;
  if (!value) return <p role="status">{de ? "Keine Vorschau verfügbar. Sie können das Original separat herunterladen." : "No preview available. You can download the original separately."}</p>;
  return <pre className="evidence-detail-file-viewer__text" dir="auto">
    <strong>{de ? "Textauszug · Schreibgeschützt · Inhalte und Formatierung können abweichen." : "Read-only text extract · Content and formatting may differ."}</strong>
    {"\n\n"}{value}
  </pre>;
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
      body = <OfficeContent key={item.id + src + (item.sha256 ?? "")} itemId={item.id} digest={item.sha256} src={src} format={format} de={de}/>;
    } else switch (item.kind) {
      case "image": body = <img alt={label} className="evidence-detail-file-viewer__media" src={src} onError={onError} referrerPolicy="no-referrer" />; break;
      case "video": body = <video controls playsInline className="evidence-detail-file-viewer__media" src={src} onError={onError} />; break;
      case "audio": body = <audio controls className="evidence-detail-file-viewer__audio" src={src} onError={onError} />; break;
      case "pdf": body = <iframe title={label} referrerPolicy="no-referrer" className="evidence-detail-file-viewer__media" src={src} onError={onError} />; break;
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
