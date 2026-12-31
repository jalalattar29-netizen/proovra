// Extract plain strings only. Never mount document markup or load embedded resources.
const MiB = 1024 * 1024;
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Unsupported or oversized document");
}
export async function readBoundedBytes(stream: ReadableStream<Uint8Array>, limit: number) {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      check(size <= limit);
      chunks.push(part.value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return bytes;
}
export async function readOffice(stream: ReadableStream<Uint8Array>, format: string) {
  const data = await readBoundedBytes(stream, 16 * MiB);
  const view = new DataView(data.buffer);
  const u16 = (p: number) => view.getUint16(p, true);
  const u32 = (p: number) => view.getUint32(p, true);
  const decode = (b: Uint8Array) => new TextDecoder("utf-8", {fatal:true}).decode(b);
  let end = data.length - 22;
  while (end >= 0 && end >= data.length - 65557 && u32(end) !== 0x06054b50) end--;
  check(end >= 0 && u32(end) === 0x06054b50 && end + 22 + u16(end+20) === data.length);
  const count = u16(end+10);
  check(count <= 2048);
  const entries = new Map<string, number>();
  let pos = u32(end+16);
  for (let i=0; i<count; i++) {
    check(u32(pos) === 0x02014b50 && !(u16(pos+8)&1));
    const name = decode(data.subarray(pos+46, pos+46+u16(pos+28)));
    check(!entries.has(name));
    entries.set(name, pos);
    pos += 46 + u16(pos+28) + u16(pos+30) + u16(pos+32);
    check(pos <= end);
  }
  let remaining = 12 * MiB;
  async function xml(name: string) {
    const p = entries.get(name);
    check(p !== undefined);
    const local = u32(p+42), length = u32(p+24), method = u16(p+10);
    check(length <= Math.min(remaining, 6*MiB) && u32(local) === 0x04034b50);
    remaining -= length;
    const start = local + 30 + u16(local+26) + u16(local+28);
    check(start + u32(p+20) <= end && (method === 0 || method === 8));
    check(decode(data.subarray(local+30, local+30+u16(local+26))) === name);
    const compressed = data.slice(start, start+u32(p+20));
    const bytes = method === 0 ? compressed : await readBoundedBytes(
      new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw")), length);
    check(bytes.length === length);
    const text = decode(bytes);
    check(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(text) && text.split("<", 150001).length < 150001);
    const doc = new DOMParser().parseFromString(text, "application/xml");
    check(!doc.querySelector("parsererror"));
    const walker = doc.createTreeWalker(doc, NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) {
      let depth = 0;
      for (let e: Element | null = walker.currentNode.parentElement; e; e = e.parentElement) check(++depth <= 48);
    }
    return doc;
  }
  const all = (root: Document | Element, tag: string) => Array.from(root.getElementsByTagNameNS("*", tag));
  const content = (el: Element, tag: string) => all(el, tag).map(t=>t.textContent ?? "").join("");
  const lines: string[] = [];
  let budget = 180000;
  function add(value: string) {
    budget -= value.length + 1;
    check(budget >= 0 && lines.length < 6000);
    lines.push(value);
  }
  let values = 0;
  if (format === "docx") {
    const doc = await xml("word/document.xml");
    for (const p of all(doc,"p")) { const line = content(p,"t"); if (line.trim()) values++; add(line); }
  } else if (format === "xlsx" || format === "pptx") {
    const book = format === "xlsx" ? "xl/workbook.xml" : "ppt/presentation.xml";
    const dir = book.split("/")[0];
    const rels = await xml(dir+"/_rels/"+book.split("/")[1]+".rels");
    const targets = new Map(all(rels,"Relationship").map(r=>[r.getAttribute("Id"),r.getAttribute("Target")]));
    const shared = entries.has("xl/sharedStrings.xml") && format === "xlsx"
      ? all(await xml("xl/sharedStrings.xml"),"si").map(s=>content(s,"t")) : [];
    const pages = all(await xml(book), format === "xlsx" ? "sheet" : "sldId");
    check(pages.length <= 80);
    for (const [i,page] of pages.entries()) {
      if (page.getAttribute("state") && page.getAttribute("state") !== "visible") continue;
      const target = targets.get(page.getAttribute("r:id"));
      check(target);
      const path = target.startsWith("/") ? target.slice(1) : dir+"/"+target;
      check(/^(xl\/worksheets\/sheet|ppt\/slides\/slide)\d+\.xml$/.test(path));
      const doc = await xml(path);
      if (format === "pptx") {
        add("\n— "+(i+1)+" —");
        for (const p of all(doc,"p")) { const line = content(p,"t"); if (line.trim()) values++; add(line); }
      } else {
        add("\n— "+page.getAttribute("name")+" —");
        for (const row of all(doc,"row")) {
          if (row.getAttribute("hidden") === "1") continue;
          for (const cell of all(row,"c")) {
            const type = cell.getAttribute("t"), v = content(cell,"v");
            const value = type === "s" ? shared[Number(v)] : type === "inlineStr" ? content(cell,"t") : v;
            if (value) { values++; add((cell.getAttribute("r") ?? "")+"  "+value); }
          }
        }
      }
    }
  } else {
    const doc = await xml("content.xml");
    for (const p of Array.from(doc.getElementsByTagName("*"))) {
      if (p.localName === "p" || p.localName === "h") add(p.textContent ?? "");
    }
  }
  const result = lines.join("\n").trim();
  check(result.length && (format.startsWith("od") || values > 0));
  return result;
}
