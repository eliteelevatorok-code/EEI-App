// Finalize attacks against the running rig (tests/rig/run.sh): double submit,
// future date, certificate/temp contradiction, phone copy differing from the sheet.
import { api, reseed, setCell, outbox, cellOf } from "./lib.mjs";
// 990008 ready to finish: steps done and every state-form detail filled (the server requires them).
const TECH = "serial permit locationAddress locationZip county owner ownerAttention ownerAddress ownerCity ownerState ownerZip natureOfBusiness entityType hoistwayLocation deviceLocation manufacturer capacity speed rise openings landings deviceType machineType installedYear codeYear".split(" ");
function prep() {
  reseed();
  for (const [k, v] of Object.entries({ maintConfirm: "Answered", accessReminder: "Sent" })) setCell("990008", k, v);
  for (const k of TECH) setCell("990008", k, k === "entityType" ? "Private" : "1");
}
prep();
const u = (await api("GET", "/api/roster")).data.accounts.flatMap((a) => a.units).find((x) => x.okla === "990008");
const report = (o={}) => ({ date: new Date().toLocaleDateString("en-CA",{timeZone:"America/Chicago"}), inspType: "Periodic", cycle: "1", test1: "", test5: "", certIssue: "Yes", tempCert: "No", condition: "No adverse conditions", notes: "rig note", added: [], ...o });
const [a, b] = await Promise.all([api("POST", "/api/finalize", { elevator: u, report: report() }), api("POST", "/api/finalize", { elevator: u, report: report() })]);
console.log("double", a.status, b.status, a.data.headers?.["x-writeback"], b.data.headers?.["x-writeback"]);
console.log("uploads", outbox().filter(o=>o.kind==="drive-upload").map(o=>o.name));
console.log("notes", JSON.stringify(cellOf("990008","notes")), "visit", cellOf("990008","visit"), "trip", cellOf("990008","tripDay"), "due", cellOf("990008","due"));
// future date + contradictions on another
prep();
setCell("990008","due","");
const fut = await api("POST", "/api/finalize", { elevator: u, report: report({ date: "2031-06-01" }) });
console.log("future date", fut.status, fut.data.error||"", "due->", cellOf("990008","due"), "trip->", cellOf("990008","tripDay"));
prep();
const c = await api("POST", "/api/finalize", { elevator: u, report: report({ certIssue: "Yes", tempCert: "60 days" }) });
console.log("cert Yes + 60-day temp", c.status, c.data.error||"accepted");
prep();
const forged = { ...u, building: "SOMEONE ELSE'S BUILDING", account: "Other Co", serial: "FORGED" };
const f = await api("POST", "/api/finalize", { elevator: forged, report: report() });
console.log("phone copy differs from sheet", f.status, outbox().filter(o=>o.kind==="drive-upload").map(o=>o.name));
reseed();
const nb = await api("POST", "/api/finalize", { elevator: { ...u, row: undefined }, report: report({ date: "1999-01-01" }) });
console.log("1999 date, not ready", nb.status, nb.data.error||"");
