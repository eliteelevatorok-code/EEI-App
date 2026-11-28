// Walk one elevator (990008, booked tomorrow) through the whole year on the rig,
// with Make simulated (make-sim.mjs): finish the report → report emails →
// invoice → payment reminders (invoice date moved back) → paid → yearly reset.
import { execFileSync } from "node:child_process";
import { api, reseed, setCell, cellOf, outbox } from "./lib.mjs";
const BP = process.argv[2];
const sim = (label) => {
  const out = execFileSync("node", [new URL("./make-sim.mjs", import.meta.url).pathname, BP, "--hourly"], { encoding: "utf8" });
  const mine = out.split("\n").filter((l) => /OK#990008|"okla":"990008"/.test(l) && !l.startsWith("SHEET-WRITE"));
  console.log(`--- ${label}\n` + (mine.join("\n") || "(nothing for 990008)"));
};
const TECH = "serial permit locationAddress locationZip county owner ownerAttention ownerAddress ownerCity ownerState ownerZip natureOfBusiness entityType hoistwayLocation deviceLocation manufacturer capacity speed rise openings landings deviceType machineType installedYear codeYear".split(" ");
reseed();
for (const [k, v] of Object.entries({ maintConfirm: "Answered", accessReminder: "Sent", safetyTest: "Yes", safetyTestDate: "6/1/2026" })) setCell("990008", k, v);
for (const k of TECH) setCell("990008", k, k === "entityType" ? "Private" : "1");
const u = (await api("GET", "/api/roster")).data.accounts.flatMap((a) => a.units).find((x) => x.okla === "990008");
const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const f = await api("POST", "/api/finalize", { elevator: u, report: { date: today, inspType: "Periodic", cycle: "1", test1: "06/2026", test5: "", certIssue: "Yes", tempCert: "No", condition: "No adverse conditions", notes: "", added: [] } });
console.log("finalize", f.status, "due now", cellOf("990008", "due"), "visit", cellOf("990008", "visit"), "trip", cellOf("990008", "tripDay"));
sim("tick 1 (report filed)");
sim("tick 2");
const back = (n) => { const d = new Date(Date.now() - n * 864e5); return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`; };
for (const n of [31, 46, 61]) { setCell("990008", "invoiceDate", back(n)); sim(`invoice date ${n} days ago`); }
setCell("990008", "paid", "Paid");
sim("marked Paid");
console.log("after reset: due", cellOf("990008", "due"), "| chain", ["twoMoEmail", "quote", "scheduling", "visit", "report", "invoice", "paid", "invoiceId", "reportFile", "lastReport"].map((k) => `${k}=${cellOf("990008", k) || "∅"}`).join(" "));
console.log("QB/push outbox:", outbox().filter((o) => o.kind !== "drive-upload").map((o) => o.kind + (o.payload?.title ? ":" + o.payload.title : "")).join(", "));
