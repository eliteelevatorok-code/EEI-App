// Calendly attacks (round 2): book via the link, unknown email, reschedule,
// double booking, booking made before the scheduling email, cancel.
// Sync is triggered through /api/calendly (what Settings calls).
import { api, reseed, setCell, cellOf, state, saveState, outbox } from "./lib.mjs";
const iso = (msFromNow) => new Date(Date.now() + msFromNow).toISOString().replace(/\.\d+Z$/, "Z");
const DAY = 864e5;
let n = 0;
const ev = (o) => ({ uri: `https://api.calendly.com/scheduled_events/RIGEV${++n}`, status: "active", start_time: iso(5 * DAY), created_at: iso(-60e3), ...o });
const inv = (email, code = "") => [{ email, name: "Pat Example", status: "active", tracking: { utm_content: code } }];
function setEvents(events) { const s = state(); s.calendly = { ...(s.calendly || {}), events }; saveState(s); }
const sync = async () => (await api("GET", "/api/calendly")).data;
const row = (okla) => ({ visit: cellOf(okla, "visit"), trip: cellOf(okla, "tripDay"), event: cellOf(okla, "bookingEvent").replace(/.*\//, "") });
const pushes = () => outbox().filter((o) => o.kind === "push").map((o) => JSON.parse(o.text).title);
function ready(okla) { // scheduling email went out an hour ago
  setCell(okla, "scheduling", "Sent"); setCell(okla, "schedSentAt", `sent ${iso(-3600e3)}`); setCell(okla, "visit", ""); setCell(okla, "tripDay", "");
}
const token = (okla) => cellOf(okla, "token");
const results = [];
const probe = async (id, what, fn) => { try { const r = await fn(); results.push({ id, what, ...r }); console.log(id, what, JSON.stringify(r)); } catch (e) { console.log(id, what, "ERROR", e.message); } };

await probe("K1", "booking through the emailed link books the elevator", async () => {
  reseed(); ready("990016"); const a = ev({ invitees: inv("someone-else@example.com", token("990016")) });
  setEvents([a]); const s = await sync(); return { sync: s.bookings ?? s, row: row("990016") };
});
await probe("K2", "booking from an unknown email, no link code (assistant books for the boss)", async () => {
  reseed(); ready("990016"); setEvents([ev({ invitees: inv("assistant@other.example") })]);
  const before = pushes().length; await sync(); await api("POST", "/api/push/run", undefined, { "x-scheduler-key": "rig-scheduler-key" });
  return { row: row("990016"), newAlerts: pushes().slice(before) };
});
await probe("K3", "reschedule (Calendly cancels the old event, creates a new one)", async () => {
  reseed(); ready("990016"); const a = ev({ invitees: inv("cust990016@example.com", token("990016")) });
  setEvents([a]); await sync(); const first = row("990016");
  const b = ev({ start_time: iso(9 * DAY), created_at: iso(-10e3), invitees: inv("cust990016@example.com", token("990016")) });
  setEvents([{ ...a, status: "canceled" }, b]); await sync();
  return { first, after: row("990016") };
});
await probe("K4", "customer books twice (two active events)", async () => {
  reseed(); ready("990016");
  setEvents([ev({ invitees: inv("cust990016@example.com", token("990016")) }), ev({ start_time: iso(12 * DAY), invitees: inv("cust990016@example.com", token("990016")) })]);
  const before = pushes().length; await sync(); await api("POST", "/api/push/run", undefined, { "x-scheduler-key": "rig-scheduler-key" });
  return { row: row("990016"), newAlerts: pushes().slice(before) };
});
await probe("K5", "booking made BEFORE this cycle's scheduling email (old link)", async () => {
  reseed(); ready("990016"); setEvents([ev({ created_at: iso(-40 * DAY), invitees: inv("cust990016@example.com", token("990016")) })]);
  await sync(); return { row: row("990016") };
});
await probe("K6", "cancel after booking (no new event)", async () => {
  reseed(); ready("990016"); const a = ev({ invitees: inv("cust990016@example.com", token("990016")) });
  setEvents([a]); await sync(); setCell("990016", "accessReminder", "Sent");
  setEvents([{ ...a, status: "canceled" }]); const before = pushes().length;
  await sync(); await api("POST", "/api/push/run", undefined, { "x-scheduler-key": "rig-scheduler-key" });
  return { row: row("990016"), access: cellOf("990016", "accessReminder"), newAlerts: pushes().slice(before) };
});
await probe("K7", "booking whose email is in a different case/with spaces", async () => {
  reseed(); ready("990016"); setEvents([ev({ invitees: inv("  CUST990016@Example.COM ") })]);
  await sync(); return { row: row("990016") };
});
await probe("K8", "Calendly down during sync", async () => {
  reseed(); ready("990016"); const { writeFileSync } = await import("node:fs");
  writeFileSync(process.env.RIG_FAULTS || "/workspace/eei-rig/faults.json", JSON.stringify({ calendly: { status: 503 } }));
  const r = await api("GET", "/api/calendly"); writeFileSync(process.env.RIG_FAULTS || "/workspace/eei-rig/faults.json", "{}");
  return { status: r.status, body: JSON.stringify(r.data).slice(0, 160) };
});
