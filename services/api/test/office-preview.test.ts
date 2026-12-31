import { afterEach, describe, expect, it, vi } from "vitest";
import { officePreview } from "../src/services/office-preview.js";

describe("office preview boundaries", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const input = {size:4, digest:"a".repeat(64), format:"docx"};
  it("rejects malformed or oversized inputs before requesting storage",async()=>{
    const storageUrl = vi.fn(async()=>"https://storage.invalid/test");
    for (const fields of [{size:0},{size:16777217},{digest:"unknown"},{format:"exe"}]) {
      expect(await officePreview({...input,...fields,storageUrl})).toBeNull();
    }
    expect(storageUrl).not.toHaveBeenCalled();
  });
  it("does not fetch an insecure source URL",async()=>{
    const fetcher=vi.fn();
    vi.stubGlobal("fetch",fetcher);
    expect(await officePreview({...input,storageUrl:async()=>"http://storage.invalid/test"})).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects short, excessive and hash-mismatched responses",async()=>{
    const storageUrl=async()=>"https://storage.invalid/test";
    for (const body of ["x","12345","1234"]) {
      const fetcher=vi.fn(async()=>new Response(body));
      vi.stubGlobal("fetch",fetcher);
      expect(await officePreview({...input,storageUrl})).toBeNull();
      expect(fetcher).toHaveBeenCalledWith(await storageUrl(),expect.objectContaining({redirect:"error",credentials:"omit"}));
    }
  });
  it("queues one overlap, refuses excess work and releases after failure", async()=>{
    let resume!: (url:string)=>void;
    const pending = new Promise<string>(resolve=>{resume=resolve;});
    const first = officePreview({...input,storageUrl:()=>pending});
    const storageUrl = vi.fn(async()=>"http://storage.invalid/test");
    const onFailure=vi.fn();
    const second = officePreview({...input,storageUrl});
    try {
      expect(await officePreview({...input,storageUrl,onFailure})).toBeNull();
      expect(onFailure).toHaveBeenCalledWith("busy");
      expect(storageUrl).not.toHaveBeenCalled();
    } finally {
      resume("http://storage.invalid/test");
      await Promise.all([first,second]);
    }
    expect(storageUrl).toHaveBeenCalledTimes(1);
  });
});
