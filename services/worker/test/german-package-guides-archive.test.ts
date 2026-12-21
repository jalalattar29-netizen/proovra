/** Local ZIP fixture: no database, storage, network, production signer or real customer material. */
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { PassThrough } from "node:stream";
import { inflateRawSync } from "node:zlib";
import archiver from "archiver";
import { expect, it } from "vitest";
import { projectTextForDisclosure } from "@proovra/shared";
import { buildReadmeDe, buildCustodianDeclarationTemplateDe, buildQualifiedPersonTemplateDe, buildSystemProcessDeclarationDe, buildVerificationReadmeDe } from "../src/german-package-guides.generated.js";
import { GERMAN_PACKAGE_GUIDE_PATHS, germanGuideReadingCopy, buildGermanManifestVerificationGuide } from "../src/german-package-guide-documents.js";
const sha=(b:Buffer|string)=>createHash("sha256").update(b).digest("hex");
// Read central-directory entries in this small fixture; the product's ZIP reader is unchanged.
function unzip(buffer:Buffer):Map<string,Buffer> {
  const end=buffer.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));
  if(end<0)throw Error("Missing ZIP directory");
  let at=buffer.readUInt32LE(end+16);const entries=new Map<string,Buffer>();
  for(let i=0;i<buffer.readUInt16LE(end+10);i++) {
    if(buffer.readUInt32LE(at)!==0x02014b50)throw Error("Invalid ZIP directory");
    const size=buffer.readUInt32LE(at+20),n=buffer.readUInt16LE(at+28),extra=buffer.readUInt16LE(at+30),comment=buffer.readUInt16LE(at+32),local=buffer.readUInt32LE(at+42);
    const name=buffer.subarray(at+46,at+46+n).toString("utf8");
    const start=local+30+buffer.readUInt16LE(local+26)+buffer.readUInt16LE(local+28);
    const raw=buffer.subarray(start,start+size),method=buffer.readUInt16LE(at+10);
    if(entries.has(name))throw Error("Duplicate ZIP path");
    if(method!==0&&method!==8)throw Error("Unexpected compression");
    entries.set(name,method===8?inflateRawSync(raw):raw);at+=46+n+extra+comment;
  }
  return entries;
}
for(const profile of ["FULL_FORENSIC","EXTERNAL_DISCLOSURE"] as const)it(`${profile}: German document ZIP fixture preserves bytes and detects tampering`,async()=>{
  const title="Original customer title";
  const params={evidenceFiles:[],metadata:{title},anchorMode: "not_configured",anchorStatusLabel:"Original status",anchorIncluded:false,hasReportArtifact:false,hasTimestampToken:false,disclosureProfile:profile} as Parameters<typeof buildReadmeDe>[0];
  const originals=new Map([["fingerprint.json",Buffer.from('{"hash":"'+"ab".repeat(32)+'"}')],["signature.txt",Buffer.from("UNCHANGED_SYNTHETIC_SIGNATURE")],["README.txt",Buffer.from("Unchanged English fixture guide")]]);
  const texts=[buildReadmeDe(params),buildGermanManifestVerificationGuide("ab".repeat(32)),buildCustodianDeclarationTemplateDe({metadata:{title}}),buildQualifiedPersonTemplateDe({}),buildSystemProcessDeclarationDe({metadata:{title},evidenceFiles:[]}),buildVerificationReadmeDe()];
  const content=new Map(originals);
  GERMAN_PACKAGE_GUIDE_PATHS.forEach((name,i)=>content.set(name,Buffer.from(projectTextForDisclosure(profile,name,germanGuideReadingCopy(name.replace(".de.","."),texts[i]!)).value)));
  const checks=Buffer.from(JSON.stringify([...content].map(([path,bytes])=>({path,sha256:sha(bytes)}))));
  const pair=generateKeyPairSync("ed25519"),seal=Buffer.from(JSON.stringify({checksumsSha256:sha(checks)})),signature=sign(null,seal,pair.privateKey);
  content.set("package-checksums.json",checks);content.set("fixture-seal.json",seal);content.set("fixture-seal.sig",signature);
  const archive=archiver("zip",{zlib:{level:6}}),stream=new PassThrough(),chunks:Buffer[]=[];
  const complete=new Promise<Buffer>((resolve,reject)=>{stream.on("data",b=>chunks.push(b));stream.on("end",()=>resolve(Buffer.concat(chunks)));stream.on("error",reject);archive.on("error",reject);});
  archive.pipe(stream);for(const [name,bytes] of content)archive.append(bytes,{name});await archive.finalize();
  const roundtrip=unzip(await complete);
  for(const [name,bytes] of content)expect(roundtrip.get(name)).toEqual(bytes);
  for(const [name,bytes] of originals)expect(roundtrip.get(name)).toEqual(bytes);
  for(const row of JSON.parse(roundtrip.get("package-checksums.json")!.toString()) as {path:string;sha256:string}[])expect(sha(roundtrip.get(row.path)!)).toBe(row.sha256);
  expect(verify(null,roundtrip.get("fixture-seal.json")!,pair.publicKey,roundtrip.get("fixture-seal.sig")!)).toBe(true);
  const changed=Buffer.concat([roundtrip.get("README.de.txt")!,Buffer.from("x")]);
  expect(sha(changed)).not.toBe(sha(roundtrip.get("README.de.txt")!));
  const tampered=Buffer.concat([seal,Buffer.from("x")]);expect(verify(null,tampered,pair.publicKey,signature)).toBe(false);
},20000);
