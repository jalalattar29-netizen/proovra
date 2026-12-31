const types = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
};

export function officePreviewFormat(mime?: string | null, name?: string | null) {
  const type = mime?.split(";")[0]?.trim().toLowerCase();
  const ext = name?.trim().toLowerCase().match(/\.([^.]+)$/)?.[1];
  for (const key of Object.keys(types) as (keyof typeof types)[]) {
    if (type === types[key] || ((!type || type === "application/octet-stream") && ext === key)) return key;
  }
  return null;
}
