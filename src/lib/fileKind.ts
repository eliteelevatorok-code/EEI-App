// What kind of file a customer really sent, judged by its first bytes, not by
// the name or type their browser claims (stress test round 2, 2026-11-28: the
// PO page filed ANY file into Robert's Drive under whatever extension and type
// the sender chose — an .exe or a web page named "po.pdf" included).
//
// Only the kinds a purchase order actually comes in are accepted: PDF, photos
// and scans (JPEG, PNG, HEIC from iPhones, WebP, GIF, TIFF) and Word/Excel.
// The saved file gets the extension and type that match its content.

export type FileKind = { ext: string; mime: string };

const starts = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.slice(from, to));

const OOXML: Record<string, FileKind> = {
  docx: { ext: ".docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  xlsx: { ext: ".xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
};
const OLE: Record<string, FileKind> = {
  doc: { ext: ".doc", mime: "application/msword" },
  xls: { ext: ".xls", mime: "application/vnd.ms-excel" },
};

// The file's real kind, or null when it isn't one we take. `name` only picks
// between look-alikes (a .docx and .xlsx are both zip files inside).
export function fileKind(bytes: Uint8Array, name = ""): FileKind | null {
  const ext = (name.toLowerCase().match(/\.([a-z0-9]{1,5})$/) || [, ""])[1] as string;
  if (starts(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { ext: ".pdf", mime: "application/pdf" }; // %PDF-
  if (starts(bytes, [0xff, 0xd8, 0xff])) return { ext: ".jpg", mime: "image/jpeg" };
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ext: ".png", mime: "image/png" };
  if (ascii(bytes, 0, 4) === "GIF8") return { ext: ".gif", mime: "image/gif" };
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return { ext: ".webp", mime: "image/webp" };
  if (starts(bytes, [0x49, 0x49, 0x2a, 0x00]) || starts(bytes, [0x4d, 0x4d, 0x00, 0x2a])) return { ext: ".tif", mime: "image/tiff" };
  if (ascii(bytes, 4, 8) === "ftyp" && /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(ascii(bytes, 8, 12))) return { ext: ".heic", mime: "image/heic" };
  if (starts(bytes, [0x50, 0x4b, 0x03, 0x04]) && OOXML[ext]) return OOXML[ext];
  if (starts(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) && OLE[ext]) return OLE[ext];
  return null;
}

export const FILE_KINDS_TEXT = "a PDF, a photo (JPG, PNG, HEIC) or a Word or Excel file";
