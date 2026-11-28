// Round 2: the public pages opened from emails (PO, safety test, pay) in depth —
// file types and sizes, double submit, and stale links after the yearly reset.
//   node tests/rig/attack-pages.mjs [--json out.json]
import { writeFileSync } from "node:fs";
import { api, reseed, setCell, cellOf, outbox, clearOutbox } from "./lib.mjs";

const out = [];
const log = (id, what, r, extra = {}) => { out.push({ id, what, status: r?.status, data: r?.data, ...extra }); console.log(id, what, r?.status, JSON.stringify(r?.data ?? "").slice(0, 140), JSON.stringify(extra).slice(0, 220)); };
reseed();
const OK = "990001";
const tok = cellOf(OK, "token");
const uploads = () => outbox().filter((m) => m.kind === "drive-upload" || m.kind === "drive-replace");
const po = (po, bytes, name, type) => { const f = new FormData(); f.set("token", tok); f.set("po", po); if (bytes) f.set("file", new File([bytes], name, { type })); return api("POST", "/api/po", f); };

// --- PO page ---
setCell(OK, "quote", "Sent");
const pdf = new TextEncoder().encode("%PDF-1.4\n% test\n");
const cases = [
  ["P1", "program named .pdf", new TextEncoder().encode("MZ\x90\0program"), "po.pdf", "application/pdf"],
  ["P2", "web page named .png", new TextEncoder().encode("<html><script>alert(1)</script>"), "po.png", "image/png"],
  ["P3", "svg", new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg' onload='x'/>"), "po.svg", "image/svg+xml"],
  ["P4", "real PDF named .exe", pdf, "po.exe", "application/x-msdownload"],
  ["P5", "4 MB + 1 byte", new Uint8Array(4 * 1024 * 1024 + 1).fill(0x25), "big.pdf", "application/pdf"],
];
for (const [id, what, b, n, t] of cases) { clearOutbox(); const r = await po("A-1", b, n, t); log(id, what, r, { uploads: uploads().map((u) => `${u.kind}:${u.name}`) }); }
clearOutbox();
const [d1, d2] = await Promise.all([po("A-2", pdf, "po.pdf", "application/pdf"), po("A-2", pdf, "po.pdf", "application/pdf")]);
const d3 = await po("A-2", pdf, "po.pdf", "application/pdf");
log("P6", "double submit + retry, same PO and file", d1, { second: d2.status, third: d3.status, uploads: uploads().map((u) => `${u.kind}:${u.name}`), poNumber: cellOf(OK, "poNumber") });
setCell(OK, "quote", ""); // yearly reset clears it
log("P7", "stale PO link after the reset", await po("OLD-9", null), { poNumber: cellOf(OK, "poNumber") });

// --- safety-test (maint) page ---
const maint = (body) => api("POST", "/api/maint", { token: tok, ...body });
setCell(OK, "maintConfirm", "Waiting");
log("M1", "future date", await maint({ result: "Yes", date: "2031-01-01" }));
log("M2", "unreal date", await maint({ result: "Yes", date: "2026-02-30" }));
log("M3", "result 'yes' lowercase", await maint({ result: "yes", date: "2026-10-01" }));
const [m1, m2] = await Promise.all([maint({ result: "Yes", date: "2026-10-01" }), maint({ result: "No" })]);
log("M4", "two different answers at once", m1, { second: m2.status, safetyTest: cellOf(OK, "safetyTest"), date: cellOf(OK, "safetyTestDate"), confirm: cellOf(OK, "maintConfirm") });
setCell(OK, "maintConfirm", "");
log("M5", "stale safety-test link after the reset", await maint({ result: "No" }), { safetyTest: cellOf(OK, "safetyTest") });

// --- pay page ---
const pay = () => api("POST", "/api/pay", { token: tok });
setCell(OK, "invoice", ""); setCell(OK, "paid", "");
log("Y1", "GET before any invoice", await api("GET", `/api/pay?t=${tok}`));
log("Y2", "Pay now before any invoice", await pay(), { paid: cellOf(OK, "paid") });
setCell(OK, "invoice", "Sent");
const [y1, y2] = await Promise.all([pay(), pay()]);
log("Y3", "double Pay now with the invoice out", y1, { second: y2.status, paid: cellOf(OK, "paid") });
setCell(OK, "invoice", ""); setCell(OK, "paid", ""); // yearly reset
log("Y4", "stale pay link after the reset (GET)", await api("GET", `/api/pay?t=${tok}`));
log("Y5", "stale pay link after the reset (Pay now)", await pay(), { paid: cellOf(OK, "paid") });
log("Y6", "unknown token", await api("GET", "/api/pay?t=nope"));

const j = process.argv.indexOf("--json");
if (j > 0) writeFileSync(process.argv[j + 1], JSON.stringify(out, null, 1));
