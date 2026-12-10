import {describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {dirname,resolve} from "node:path";
import {buildReportOnlyCsp,AWS_S3_EVIDENCE_FRAME_SOURCES} from "../../lib/security/csp-report-only";
const directive=(policy:string,key:string)=>policy.split(";").find(s=>s.trim().startsWith(key+" "))!.trim().split(/\s+/).slice(1);
describe("PDF preview frame destinations",()=>{
 it("permits the known evidence bucket on both policies without a generic S3 or HTTPS frame source",()=>{
  const sources=directive(buildReportOnlyCsp("nonce",{apiBase:"https://api.proovra.com"}),"frame-src");
  for(const origin of AWS_S3_EVIDENCE_FRAME_SOURCES)expect(sources).toContain(origin);
  expect(sources).not.toContain("https:");expect(sources).not.toContain("https://*.amazonaws.com");expect(sources).not.toContain("https://s3.eu-central-1.amazonaws.com");
  const middleware=readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),"../../middleware.ts"),"utf8");expect(middleware).toContain('${AWS_S3_EVIDENCE_FRAME_SOURCES.join(" ")}');
 });
 it("keeps configured local storage and OAuth frames without altering object/ancestor restrictions",()=>{
  const policy=buildReportOnlyCsp("nonce",{apiBase:"http://127.0.0.1:8091",storageOrigin:"http://127.0.0.1:59000"});
  expect(directive(policy,"frame-src")).toEqual(expect.arrayContaining(["'self'","https://accounts.google.com","https://appleid.apple.com","http://127.0.0.1:59000"]));
  expect(directive(policy,"object-src")).toEqual(["'none'"]);expect(directive(policy,"frame-ancestors")).toEqual(["'none'"]);
 });
});
