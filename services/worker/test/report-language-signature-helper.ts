import {createHash,createVerify} from 'node:crypto';import {createRequire} from 'node:module';import {mkdirSync,writeFileSync} from 'node:fs';import {join} from 'node:path';import {expect} from 'vitest';import {SignPdf} from '@signpdf/signpdf';import {P12Signer} from '@signpdf/signer-p12';import {PDFDocument} from 'pdf-lib';import {addReportSignaturePlaceholder} from '../src/pdf/add-report-signature-placeholder.js';import {extractPdfTextWithPdfjs} from '../src/pdf/pdfjs-runtime.js';
const requireFromSigner=createRequire(createRequire(import.meta.url).resolve('@signpdf/signer-p12'));const forge=requireFromSigner('node-forge');
async function prepare(bytes: Buffer) {
  return addReportSignaturePlaceholder({ pdfBuffer: bytes, reason: "Test only", contactInfo: "test@example.invalid",
    name: "Ephemeral regression identity", location: "Test", signatureLength: 20000 });
}
function checkXref(bytes: Buffer) {
  const all = [...bytes.toString("latin1").matchAll(/startxref\s+(\d+)/g)];
  const offset = Number(all.at(-1)?.[1]);
  expect(bytes.subarray(offset, offset + 4).toString()).toBe("xref");
}
type DerNode = { tag: number; start: number; body: number; end: number; children: DerNode[] };
function der(bytes: Buffer, start = 0): DerNode {
  let pos = start;
  const tag = bytes[pos++];
  let length = bytes[pos++];
  if (length & 128) {
    const count = length & 127;
    if (!count || count > 4) throw Error("Invalid DER length");
    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + bytes[pos++];
  }
  const body = pos, end = pos + length;
  if (end > bytes.length) throw Error("Truncated DER");
  const children: DerNode[] = [];
  if (tag & 32) while (pos < end) { const child = der(bytes, pos); children.push(child); pos = child.end; }
  return { tag, start, body, end, children };
}
export async function verifyReportLanguageSignature(unsigned:Buffer,locale:string){const nested=false;

      const keys = forge.pki.rsa.generateKeyPair(2048);
      const cert = forge.pki.createCertificate();
      cert.publicKey = keys.publicKey;
      cert.serialNumber = "01";
      cert.validity.notBefore = new Date(Date.now() - 60000);
      cert.validity.notAfter = new Date(Date.now() + 86400000);
      cert.setSubject([{ name: "commonName", value: "Ephemeral PDF regression" }]);
      cert.setIssuer(cert.subject.attributes);
      cert.sign(keys.privateKey, forge.md.sha256.create());
      const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], "test-only", { algorithm: "3des" });
      const signer = new P12Signer(Buffer.from(forge.asn1.toDer(p12).getBytes(), "binary"), { passphrase: "test-only" });

      const signed = await new SignPdf().sign(await prepare(unsigned), signer);
      checkXref(signed);
      const range = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(signed.toString("latin1"));
      expect(range).not.toBeNull();
      const [a, b, c, d] = range!.slice(1).map(Number);
      expect(a).toBe(0);
      expect(c + d).toBe(signed.length);
      expect(signed[b]).toBe(60);
      expect(signed[c - 1]).toBe(62);
      const content = Buffer.concat([signed.subarray(a, a + b), signed.subarray(c, c + d)]);
      const padded = Buffer.from(signed.subarray(b + 1, c - 1).toString(), "hex");
      const root = der(padded);
      const cms = padded.subarray(0, root.end);
      const signedData = root.children[1].children[0];
      const signerInfo = signedData.children.at(-1)!.children[0];
      const attributes = signerInfo.children.find(n => n.tag === 0xa0)!;
      const signature = signerInfo.children.find(n => n.tag === 4)!;
      const digestAttribute = attributes.children.find(n =>
        padded.subarray(n.children[0].body, n.children[0].end).toString("hex") === "2a864886f70d010904")!;
      const digest = digestAttribute.children[1].children[0];
      expect(padded.subarray(digest.body, digest.end).toString("hex")).toBe(createHash("sha256").update(content).digest("hex"));
      const signedAttributes = Buffer.from(padded.subarray(attributes.start, attributes.end));
      signedAttributes[0] = 0x31;
      const verifier = createVerify("RSA-SHA256");
      verifier.update(signedAttributes);
      expect(verifier.verify(forge.pki.publicKeyToPem(keys.publicKey), padded.subarray(signature.body, signature.end))).toBe(true);
      if (process.env.REPORT_SIGNATURE_PROOF_DIR) {
        mkdirSync(process.env.REPORT_SIGNATURE_PROOF_DIR, { recursive: true });
        const name = nested ? "nested-16" : "flat-1";
        writeFileSync(join(process.env.REPORT_SIGNATURE_PROOF_DIR, `${name}-unsigned.pdf`), unsigned);
        writeFileSync(join(process.env.REPORT_SIGNATURE_PROOF_DIR, `${name}-signed.pdf`), signed);
        writeFileSync(join(process.env.REPORT_SIGNATURE_PROOF_DIR, `${name}-signature.der`), cms);
        writeFileSync(join(process.env.REPORT_SIGNATURE_PROOF_DIR, `${name}-signed-bytes.bin`), content);
      }
    
const unsignedDoc=await PDFDocument.load(unsigned,{updateMetadata:false}),bdoc=await PDFDocument.load(signed,{updateMetadata:false});expect(bdoc.getPageCount()).toBe(unsignedDoc.getPageCount());expect(await extractPdfTextWithPdfjs(signed)).toBe(await extractPdfTextWithPdfjs(unsigned));if(process.env.REPORT_LANGUAGE_PROOF_DIR)writeFileSync(join(process.env.REPORT_LANGUAGE_PROOF_DIR,locale+'-signed.pdf'),signed);
}
