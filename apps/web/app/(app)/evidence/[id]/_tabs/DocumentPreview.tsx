"use client";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

function Paper({pdf, number, zoom, de}:{pdf:PDFDocumentProxy; number:number; zoom:number; de:boolean}) {
  const area = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLCanvasElement>(null);
  const [width,setWidth] = useState(0);
  const [state,setState] = useState<"loading"|"ready"|"failed">("loading");
  useEffect(()=>{
    const box = area.current;
    if (!box) return;
    box.scrollTo(0,0);
    const resize = ()=>setWidth(Math.max(1,box.clientWidth-32));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(box);
    return ()=>observer.disconnect();
  },[number]);
  useEffect(()=>{
    const canvas=paper.current;
    if (!canvas || !width) return;
    let cancelled=false;
    let task:RenderTask|undefined;
    setState("loading");
    async function paint(target:HTMLCanvasElement) {
      const page = await pdf.getPage(number);
      if (cancelled) return;
      const base=page.getViewport({scale:1});
      const scale=Math.min(width/base.width*zoom/100, 8192/Math.max(base.width,base.height),
        Math.sqrt(10000000/(base.width*base.height)));
      if (!Number.isFinite(scale) || scale<=0) throw Error("Invalid page size");
      const viewport=page.getViewport({scale});
      target.width=Math.ceil(viewport.width);
      target.height=Math.ceil(viewport.height);
      task=page.render({canvas:target,viewport});
      await task.promise;
      if (!cancelled) setState("ready");
    }
    void paint(canvas).catch(()=>{if(!cancelled)setState("failed");});
    return ()=>{cancelled=true;task?.cancel();canvas.width=0;canvas.height=0;};
  },[pdf,number,zoom,width]);
  return <div className="document-paper" ref={area} aria-busy={state==="loading"}>
    {state!=="ready" && <p role="status">{state==="failed" ?
      (de?"Seite konnte nicht angezeigt werden.":"Could not display this page.") :
      (de?"Seite wird geladen…":"Loading page…")}</p>}
    <canvas hidden={state!=="ready"} ref={paper} aria-label={`${de?"Seite":"Page"} ${number}`}/>
  </div>;
}

export function PdfPages({bytes,office,de}:{bytes:Uint8Array;office:boolean;de:boolean}) {
  const [pdf,setPdf]=useState<PDFDocumentProxy|null>(null);
  const [failed,setFailed]=useState(false);
  const [number,setNumber]=useState(1);
  const [zoom,setZoom]=useState(100);
  const [expanded,setExpanded]=useState(false);
  useEffect(()=>{
    let disposed=false;
    let loading:ReturnType<typeof import("pdfjs-dist").getDocument>|undefined;
    async function open(){
      const engine=await import("pdfjs-dist/legacy/build/pdf.mjs");
      if (disposed) return;
      engine.GlobalWorkerOptions.workerSrc=new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs",import.meta.url).href;
      loading=engine.getDocument({data:bytes.slice(),isEvalSupported:false,useWasm:false,useWorkerFetch:false,
        maxImageSize:24000000,canvasMaxAreaInBytes:40000000});
      const doc=await loading.promise;
      if (!disposed) setPdf(doc);
    }
    void open().catch(()=>{if(!disposed)setFailed(true);});
    return ()=>{disposed=true;void loading?.destroy().catch(()=>undefined);};
  },[bytes]);
  if(failed)return <p role="status">{de?"PDF-Vorschau nicht verfügbar.":"PDF preview unavailable."}</p>;
  if(!pdf)return <p role="status">{de?"Vorschau wird geladen…":"Loading preview…"}</p>;
  return <section className="document-preview" data-expanded={expanded}>
    <div className="document-tools">
      <small>{de?"Schreibgeschützte Vorschau":"Read-only preview"}{office && (de?" · Darstellung kann abweichen.":" · Layout may differ.")}</small>
      <div>
        <button type="button" aria-label={de?"Vorherige Seite":"Previous page"} disabled={number===1} onClick={()=>setNumber(n=>Math.max(1,n-1))}>‹</button>
        <span aria-live="polite">{de?"Seite":"Page"} {number} / {pdf.numPages}</span>
        <button type="button" aria-label={de?"Nächste Seite":"Next page"} disabled={number===pdf.numPages} onClick={()=>setNumber(n=>Math.min(pdf.numPages,n+1))}>›</button>
      </div>
      <div>
        <button type="button" aria-label={de?"Verkleinern":"Zoom out"} disabled={zoom<=50} onClick={()=>setZoom(z=>Math.max(50,z-25))}>−</button>
        <button type="button" onClick={()=>setZoom(100)}>{zoom===100?(de?"Seitenbreite":"Fit width"):`${zoom}%`}</button>
        <button type="button" aria-label={de?"Vergrößern":"Zoom in"} disabled={zoom>=300} onClick={()=>setZoom(z=>Math.min(300,z+25))}>+</button>
        <button type="button" aria-pressed={expanded} onClick={()=>setExpanded(x=>!x)}>{expanded?(de?"Zurück":"Restore"):(de?"Vollbild":"Expand")}</button>
      </div>
    </div>
    <Paper pdf={pdf} number={number} zoom={zoom} de={de}/>
  </section>;
}
