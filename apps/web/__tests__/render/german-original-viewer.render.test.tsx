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
