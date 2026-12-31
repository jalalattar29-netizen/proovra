import { createHash } from "node:crypto";
import { createConnection } from "node:net";

// Preserve the one-conversion memory limit. Absorb one brief overlap without
// fetching a second original while the first conversion is still running.
let active = false;
let waiting: (() => void) | undefined;
function acquire(): Promise<boolean> {
  if (!active) {
    active = true;
    return Promise.resolve(true);
  }
  if (waiting) return Promise.resolve(false);
  return new Promise(resolve => {
    const timeout = setTimeout(() => { waiting = undefined; resolve(false); }, 4000);
    waiting = () => { clearTimeout(timeout); resolve(true); };
  });
}
function release() {
  const next = waiting;
  waiting = undefined;
  if (next) next();
  else active = false;
}
type PreviewFailure = "input" | "busy" | "storage" | "size" | "digest" | "converter";
function convert(data: Buffer, format: string, digest: string) {
  return new Promise<Buffer>((resolve,reject) => {
    const socket = createConnection("/run/proovra-office/office.sock");
    const timer = setTimeout(()=>socket.destroy(Error("preview timeout")),70000);
    const chunks: Buffer[] = [];
    let total = 0;
    socket.on("connect",()=>{
      const header = Buffer.alloc(8,32);
      header.write(format,0,4,"ascii");
      header.writeUInt32BE(data.length,4);
      socket.write(header);
      socket.write(data);
    });
    socket.on("data",(chunk:Buffer)=>{
      total += chunk.length;
      if (total>16000032) socket.destroy(Error("preview size"));
      else chunks.push(chunk);
    });
    socket.on("error",reject);
    socket.on("close",()=>{clearTimeout(timer);reject(Error("preview closed"));});
    socket.on("end",()=>{
      const response=Buffer.concat(chunks);
      const pdf=response.subarray(32);
      if (response.subarray(0,32).toString("hex")!==digest ||
          !pdf.subarray(0,5).equals(Buffer.from("%PDF-")) ||
          !pdf.subarray(-1024).includes("%%EOF")) return reject(Error("invalid preview"));
      resolve(pdf);
    });
  });
}

export async function officePreview(input:{
  size:number; format:string; digest:string; storageUrl:()=>Promise<string>; onFailure?:(reason:PreviewFailure)=>void;
}) {
  function fail(reason:PreviewFailure) {
    input.onFailure?.(reason);
    return null;
  }
  if (!Number.isSafeInteger(input.size) || input.size<1 || input.size>16777216 ||
      !/^(docx|xlsx|pptx|odt|ods|odp)$/.test(input.format) || !/^[a-f0-9]{64}$/.test(input.digest)) return fail("input");
  if (!(await acquire())) return fail("busy");
  let stage: PreviewFailure = "storage";
  try {
    const url=new URL(await input.storageUrl());
    if (url.protocol!=="https:" || url.username || url.password) return fail("storage");
    const source=await fetch(url.href,{signal:AbortSignal.timeout(20000),redirect:"error",credentials:"omit"});
    if (!source.ok || !source.body) { await source.body?.cancel(); return fail("storage"); }
    const reader=source.body.getReader();
    const data=Buffer.alloc(input.size);
    let pos=0;
    try {
      for (;;) {
        const part=await reader.read();
        if (part.done) break;
        if (pos+part.value.byteLength>data.length) return fail("size");
        data.set(part.value,pos);
        pos+=part.value.byteLength;
      }
    } finally { await reader.cancel().catch(()=>undefined); }
    if (pos!==input.size) return fail("size");
    if (createHash("sha256").update(data).digest("hex")!==input.digest) return fail("digest");
    stage = "converter";
    return await convert(data,input.format,input.digest);
  } catch { return fail(stage); }
  finally {release();}
}
