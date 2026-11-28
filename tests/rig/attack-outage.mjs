// Round 2: outage recovery and hand edits to Config. Run against the rig (tests/rig/run.sh).
//   node tests/rig/attack-outage.mjs [--json out.json]
import { writeFileSync } from "node:fs";
import { api, KEY, state, saveState, reseed, outbox, clearOutbox, faults } from "./lib.mjs";

const out = [];
const log = (id, what, r, extra = {}) => { out.push({ id, what, status: r?.status, data: r?.data, ...extra }); console.log(id, what, r?.status, JSON.stringify(r?.data ?? "").slice(0, 160), JSON.stringify(extra).slice(0, 200)); };
const cfgSet = (k, v) => { const s = state(); const c = s.sheets.Config; const i = c.findIndex((r) => r[0] === k); if (v === null) { if (i > 0) c.splice(i, 1); } else if (i > 0) c[i][1] = v; else c.push([k, v]); saveState(s); };
const cfgGet = (k) => (state().sheets.Config.find((r) => r[0] === k) ?? [])[1];
const pushes = () => outbox().filter((m) => m.kind === "push" || m.to === "push" || JSON.stringify(m).includes("push"));
const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();

reseed();
cfgSet("masterSwitch", "On");

// O1: 2.5 hour gap (under the 3 hour GAP) → recorded, no alert (by design).
cfgSet("lastCheck", ago(2.5)); clearOutbox();
let r = await api("GET", "/api/switches/master", undefined, KEY);
log("O1", "2.5h gap then a check", r, { pushes: pushes().length, lastCheckMovedToNow: Date.now() - Date.parse(cfgGet("lastCheck")) < 60_000 });

// O2: 4 hour gap → exactly one alert, then a second check doesn't alert again.
cfgSet("lastCheck", ago(4)); clearOutbox();
r = await api("GET", "/api/switches/master", undefined, KEY);
const first = pushes().length;
cfgSet("lastCheck", ago(4));
await api("GET", "/api/switches/master", undefined, KEY);
log("O2", "4h gap, two checks", r, { pushesAfterFirst: first, pushesAfterSecond: pushes().length, sample: pushes()[0] });

// O3: the outage is the sheet itself: Sheets fails for a while, then recovers.
faults({ sheets: { status: 503, times: 1000 } }); clearOutbox();
const during = [];
for (let i = 0; i < 3; i++) during.push((await api("GET", "/api/switches/master", undefined, KEY)).status);
faults({}); cfgSet("lastCheck", ago(5));
r = await api("GET", "/api/switches/master", undefined, KEY);
log("O3", "sheets down then back", r, { during, pushes: pushes().length });

// O4: lastCheck hand-edited to garbage → no alert, rewritten.
cfgSet("lastCheck", "yesterday-ish"); clearOutbox();
r = await api("GET", "/api/switches/master", undefined, KEY);
log("O4", "lastCheck garbage", r, { pushes: pushes().length, lastCheck: cfgGet("lastCheck") });

// C1: pushRunSecret row deleted / typo'd → every scheduled call refused, nothing tells anyone.
const secret = cfgGet("pushRunSecret");
for (const [id, v] of [["C1a", null], ["C1b", "rig-scheduler-key "], ["C1c", "Rig-Scheduler-Key"]]) {
  cfgSet("pushRunSecret", v); clearOutbox();
  const m = await api("GET", "/api/switches/master", undefined, KEY);
  const p = await api("POST", "/api/push/problem", { okla: "", building: "x", step: "y", error: "z" }, KEY);
  const pr = await api("POST", "/api/push/run", {}, KEY);
  log(id, `pushRunSecret=${v === null ? "(row deleted)" : JSON.stringify(v)}`, m, { problem: p.status, pushRun: pr.status, pushes: pushes().length });
}
cfgSet("pushRunSecret", secret);

// C2: masterSwitch hand-typed variants.
for (const v of ["on", " On", "ON", "Yes", "", "Of"]) {
  cfgSet("masterSwitch", v);
  const m = await api("GET", "/api/switches/master", undefined, KEY);
  log("C2", `masterSwitch=${JSON.stringify(v)}`, m);
}
cfgSet("masterSwitch", "On");

// C3: garbage in other Config values the app reads.
for (const [k, v] of [["morningHour", "nine"], ["morningHour", "25"], ["reportYearStart", "x"]]) {
  const before = cfgGet(k); cfgSet(k, v);
  const pr = await api("POST", "/api/push/run", {}, KEY);
  const ro = await api("GET", "/api/roster", undefined, {});
  log("C3", `${k}=${v}`, pr, { roster: ro.status });
  cfgSet(k, before ?? null);
}

const j = process.argv.indexOf("--json");
if (j > 0) writeFileSync(process.argv[j + 1], JSON.stringify(out, null, 1));
