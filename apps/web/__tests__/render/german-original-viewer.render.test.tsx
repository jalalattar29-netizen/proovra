import { detectEvidenceAssetKind } from "@proovra/shared-evidence-presentation";
import { describe, expect, it } from "vitest";
import { germanFeedback, translateFeedbackMessage } from "../../lib/feedback/german-feedback";
import { viewableSource } from "../../app/(app)/evidence/[id]/_tabs/SelectedFileViewer";

describe("evidence viewer and feedback", () => {
  const item = {id:"b",index:1,isPrimary:false,label:"photo",kind:"image" as const,downloadable:true,previewable:true,viewUrl:"https://files.test/b.jpg"};
  it("uses only the selected previewable file", () => {
    const base="https://app.test";
    expect(viewableSource(item,base)).toBe(item.viewUrl);
    expect(viewableSource({...item,previewable:false},base)).toBeNull();
    expect(viewableSource({...item,artifactClass:"CAPTURE_MANIFEST"},base)).toBeNull();
    expect(viewableSource({...item,previewRole:"download_only"},base)).toBeNull();
    expect(viewableSource({...item,viewUrl:"javascript:void(0)"},base)).toBeNull();
    expect(viewableSource(null,base)).toBeNull();
  });
  it("handles untitled German messages and preserves English and arbitrary content", () => {
    const message="This record is stored as several original files. Use Download original files.";
    expect(germanFeedback("de",undefined,message)?.message).toContain("mehreren Originaldateien");
    expect(germanFeedback("en",undefined,message)).toBeUndefined();
    expect(germanFeedback("de",undefined,"Failed to open original.pdf")).toBeUndefined();
    expect(translateFeedbackMessage("Report v12 is not available.")).toBe("Bericht v12 ist nicht verfügbar.");
  });
});

describe("file preview boundaries", () => {
  it("keeps binary containers out of the text viewer", () => {
    for (const suffix of ["wordprocessingml.document", "spreadsheetml.sheet", "presentationml.presentation"]) {
      expect(detectEvidenceAssetKind("application/vnd.openxmlformats-officedocument." + suffix)).toBe("other");
    }
    for (const mime of ["application/zip", "application/msword", "application/octet-stream", "application/vnd.ms-excel", "application/vnd.oasis.opendocument.text", "application/x-binary; name=file.xml"]) {
      expect(detectEvidenceAssetKind(mime)).toBe("other");
    }
    const base = "https://app.test";
    const item = {id:"x",index:0,isPrimary:true,label:"a.txt",mimeType:"text/plain",kind:"text" as const,downloadable:true,previewable:true,viewUrl:"https://files.test/a"};
    expect(viewableSource(item, base)).toBe(item.viewUrl);
    for (const ext of ["DOCX", "xlsx", "pptx", "zip", "doc", "xls", "odt", "exe"]) {
      expect(viewableSource({...item,originalFileName:"file." + ext}, base)).toBeNull();
    }
    expect(viewableSource({...item,mimeType:"application/zip"}, base)).toBeNull();
  });
  it("recognizes supported text and PDF types with parameters", () => {
    for (const mime of ["text/plain; charset=UTF-8", "text/csv", "application/json", "application/xml", "application/ld+json"]) {
      expect(detectEvidenceAssetKind(mime)).toBe("text");
    }
    expect(detectEvidenceAssetKind("application/pdf; name=file.pdf")).toBe("pdf");
  });
});

describe("private document viewer grants", () => {
  it("requires a preview and original download grant for office documents", () => {
    const base = "https://app.test";
    const file = { id:"x", index:0, label:"a.docx", kind:"other" as const, isPrimary:true,
      downloadable:true, previewable:true, viewUrl:"https://files.test/a" };
    expect(viewableSource(file,base)).toBe(file.viewUrl);
    expect(viewableSource({...file,downloadable:false},base)).toBeNull();
    expect(viewableSource({...file,previewable:false},base)).toBeNull();
    expect(viewableSource({...file,previewRole:"download_only"},base)).toBeNull();
    expect(viewableSource({...file,previewRole:"metadata_only"},base)).toBeNull();
    expect(viewableSource({...file,artifactClass:"CAPTURE_MANIFEST"},base)).toBeNull();
  });
});

describe("bounded document input",()=>{
  it("preserves bytes across chunks and refuses input over the byte limit",async()=>{
    const {readBoundedBytes}=await import("../../app/(app)/evidence/[id]/_tabs/office-preview");
    const stream=()=>new ReadableStream<Uint8Array>({start(controller){
      controller.enqueue(Uint8Array.of(0,255));
      controller.enqueue(Uint8Array.of(3));
      controller.close();
    }});
    expect(Array.from(await readBoundedBytes(stream(),3))).toEqual([0,255,3]);
    await expect(readBoundedBytes(stream(),2)).rejects.toThrow();
  });
});
