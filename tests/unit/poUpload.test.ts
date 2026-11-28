import { beforeEach, describe, expect, it, vi } from "vitest";
import { fileKind } from "@/lib/fileKind";

describe("fileKind (judged by content, not by name)", () => {
  const b = (...x: number[]) => new Uint8Array([...x, 0, 0, 0, 0, 0, 0, 0, 0]);
  const s = (t: string) => new Uint8Array([...t].map((c) => c.charCodeAt(0)));
  it("takes the kinds a PO comes in", () => {
    expect(fileKind(s("%PDF-1.7 ..."), "x.bin")?.ext).toBe(".pdf");
    expect(fileKind(b(0xff, 0xd8, 0xff, 0xe0))?.mime).toBe("image/jpeg");
    expect(fileKind(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))?.ext).toBe(".png");
    expect(fileKind(s("\0\0\0\x18ftypheic...."))?.ext).toBe(".heic");
    expect(fileKind(s("RIFF\0\0\0\0WEBPVP8 "))?.ext).toBe(".webp");
    expect(fileKind(b(0x50, 0x4b, 0x03, 0x04), "PO.DOCX")?.ext).toBe(".docx");
    expect(fileKind(b(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1), "po.xls")?.ext).toBe(".xls");
  });
  it("refuses programs, web pages and zips dressed up as documents", () => {
    expect(fileKind(s("MZ\x90\0 this program"), "po.pdf")).toBeNull();
    expect(fileKind(s("<html><script>"), "po.pdf")).toBeNull();
    expect(fileKind(s("<svg onload=x>"), "po.png")).toBeNull();
    expect(fileKind(b(0x50, 0x4b, 0x03, 0x04), "po.zip")).toBeNull();
    expect(fileKind(new Uint8Array(), "po.pdf")).toBeNull();
  });
});

const m = vi.hoisted(() => ({ save: vi.fn(async (..._a: unknown[]) => "https://drive.google.com/file/d/p1/view"), record: vi.fn(async (..._a: unknown[]) => {}) }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/google", () => ({ saveFileReplacing: m.save }));
vi.mock("@/lib/push", () => ({ sendAlert: async () => {} }));
vi.mock("@/lib/po", () => ({
  findForPO: async () => ({ row: 5, okla: "990001", building: "B", account: "Acme", alreadyPO: "", invoiced: false, open: true }),
  recordPO: m.record,
}));
import { POST } from "@/app/api/po/route";

const send = (bytes: Uint8Array, name: string, type: string) => {
  const f = new FormData();
  f.set("token", "t");
  f.set("po", "PO 77");
  f.set("file", new File([bytes as BlobPart], name, { type }));
  return POST(new Request("http://x/api/po", { method: "POST", body: f }));
};

describe("PO page upload", () => {
  beforeEach(() => { m.save.mockClear(); m.record.mockClear(); });
  it("refuses a file that isn't a document, whatever it's called", async () => {
    const r = await send(new TextEncoder().encode("MZ\x90\0program"), "po.pdf", "application/pdf");
    expect(r.status).toBe(400);
    expect(m.save).not.toHaveBeenCalled();
    expect(m.record).not.toHaveBeenCalled();
  });
  it("saves under the content's own extension and type, replacing a same-name file", async () => {
    const r = await send(new TextEncoder().encode("%PDF-1.4 hello"), "scan.exe", "application/x-msdownload");
    expect(r.status).toBe(200);
    expect(m.save).toHaveBeenCalledWith("PO-990001-PO_77.pdf", expect.any(Uint8Array), "application/pdf", "Acme");
  });
});
