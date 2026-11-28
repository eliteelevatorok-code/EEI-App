import { readConfig, writeConfig } from "@/lib/config";
import { FIRST_ROW, cell, readRows, writeRow } from "@/lib/sheet";

// The on/off switches.
//   Master switch — Config tab, row labelled "masterSwitch". Off halts everything.
//   Per-elevator  — the Elevators "Active" column. Off pauses just that elevator.
// Per elevator, only the word "Off" pauses; anything else (including blank)
// counts as on, so a row can never be paused by accident. The MASTER switch is
// stricter — see masterState below. Checked by the Make automation (via
// /api/switches/master and each route's filter), the billing steps in
// src/lib/invoice.ts, and the phone alerts in src/lib/push.ts.

const MASTER_LABEL = "masterSwitch";
const isOff = (v: string | undefined) => (v ?? "").trim().toLowerCase() === "off";

// Is this Elevators row (already read from the sheet) switched off?
export const isRowPaused = (row: string[]) => isOff(cell(row, "active"));

// Config row: when a scheduled check last got through (see heartbeat.ts).
export const LAST_CHECK = "lastCheck";

// The master switch from an already-read Config map.
// BEHAVIOR CHANGE (stress test M1, 2026-11-28): it used to be "anything but Off
// is on", so a hand-typed "of", "Paused", "No" or a blanked cell kept every
// automatic email going. Now:
//   On / Yes / True / Running            → on
//   Off / No / False / Paused / Stop(ped) → off
//   anything else typed in the cell       → OFF (fail closed) — /api/switches/master
//                                           alerts once a day so it gets fixed
//   no masterSwitch row at all           → on (as before: a fresh dashboard runs)
const ON_WORDS = ["on", "yes", "true", "running"];
const OFF_WORDS = ["off", "no", "false", "paused", "pause", "stop", "stopped"];
export function masterState(cfg: Map<string, string>): { on: boolean; unreadable?: string } {
  if (!cfg.has(MASTER_LABEL)) return { on: true };
  const raw = cfg.get(MASTER_LABEL) ?? "";
  const v = raw.trim().toLowerCase();
  if (ON_WORDS.includes(v)) return { on: true };
  if (OFF_WORDS.includes(v)) return { on: false };
  return { on: false, unreadable: raw };
}
export const masterFrom = (cfg: Map<string, string>) => masterState(cfg).on;

// Just the master switch — one small read of the Config tab. (Missing = on.)
export async function isMasterOn(): Promise<boolean> {
  return masterFrom(await readConfig());
}

export type SwitchState = {
  master: boolean; // true = running
  elevators: { row: number; okla: string; building: string; on: boolean }[];
};

// The master switch plus every elevator's switch (for the app's switch screens).
export async function readSwitches(): Promise<SwitchState> {
  const [master, rows] = await Promise.all([isMasterOn(), readRows()]);
  const elevators: SwitchState["elevators"] = [];
  rows.forEach((r, i) => {
    const okla = cell(r, "okla");
    if (okla) elevators.push({ row: FIRST_ROW + i, okla, building: cell(r, "building"), on: !isRowPaused(r) });
  });
  return { master, elevators };
}

// AUTOMATION SILENT (stress test round 2, 2026-11-28). The heartbeat alert
// (heartbeat.ts) only fires when a scheduled check finally gets through again —
// and the phone alerts themselves are sent by a scheduled call. So if Make stops
// calling for good (scenario turned off, out of operations, or the scheduler key
// in Config no longer matches Make's), NOTHING ever says so: every email just
// stops. The app's own screens show it instead: while the master switch is on
// and the last check is over SILENT_AFTER old, this is the time it stopped.
export const SILENT_AFTER = 3 * 60 * 60_000; // checks run every 15 min (same as heartbeat GAP)
export function automationSilentSince(cfg: Map<string, string>, now = Date.now()): string | null {
  if (!masterFrom(cfg)) return null;
  const t = Date.parse(cfg.get(LAST_CHECK) ?? "");
  if (Number.isNaN(t)) return null; // never recorded yet (fresh dashboard): nothing to compare
  return now - t > SILENT_AFTER ? new Date(t).toISOString() : null;
}

// Flip the master switch.
export async function setMaster(on: boolean): Promise<void> {
  await writeConfig(MASTER_LABEL, on ? "On" : "Off");
  // Coming back on after a pause: start the missed-checks clock fresh, so the
  // pause itself isn't reported as an outage (heartbeat.ts).
  if (on) await writeConfig(LAST_CHECK, new Date().toISOString());
}

// Flip one elevator's switch.
export async function setElevatorSwitch(row: number, on: boolean): Promise<void> {
  await writeRow(row, { active: on ? "On" : "Off" });
}
