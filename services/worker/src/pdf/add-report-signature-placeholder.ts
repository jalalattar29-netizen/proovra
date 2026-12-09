import { PDFDocument } from "pdf-lib";
import { pdflibAddPlaceholder } from "@signpdf/placeholder-pdf-lib";

/** Prepare newly rendered, unsigned reports before the existing P12 signer runs. */
export async function addReportSignaturePlaceholder(input: {
  pdfBuffer: Buffer;
  reason: string;
  contactInfo: string;
  name: string;
  location: string;
  signatureLength: number;
}): Promise<Buffer> {
  // A PDF object parser follows nested page trees and the writer computes xref
  // offsets from the serialized bytes. Do not repair bytes after signing.
  const pdfDoc = await PDFDocument.load(input.pdfBuffer, { updateMetadata: false });
  const page = pdfDoc.getPages()[0];
  if (!page) throw new Error("Cannot sign a report without a page.");
  pdflibAddPlaceholder({
    pdfPage: page,
    reason: input.reason,
    contactInfo: input.contactInfo,
    name: input.name,
    location: input.location,
    signatureLength: input.signatureLength,
  });
  // SignPdf requires the ByteRange placeholder to be in uncompressed objects.
  return Buffer.from(await pdfDoc.save({
    useObjectStreams: false,
    addDefaultPage: false,
    updateFieldAppearances: false,
  }));
}
