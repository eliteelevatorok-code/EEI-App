import { cell } from "@/lib/sheet";
import { fieldProblem, sameOkla } from "@/lib/fields";

// SHEET HEALTH (stress test round 2, 2026-11-28). The app's forms check what
// people type, but the dashboard is also edited by hand — and a bad hand edit
// used to fail SILENTLY: an unreadable due date ("13/45/2026") never gets a
// heads-up, a quote or a past-due alert (Make can't read it either); a bad email
// makes every email step fail; a doubled OK # sends everything twice. Each of
// these is now one phone alert (the usual once-per-problem rule) naming the
// elevator and the fix. The key carries the bad value, so fixing the cell
// clears the alert and a new mistake is announced again.

export type RowIssue = { key: string; title: string };

// Active: only exactly "Off" pauses (the app rewrites "off", " OFF " … to "Off"
// at every run — fillMissingTokens). Anything else typed there — "paused",
// "no", "off - modernizing" — reads as ACTIVE to both the app and Make, so the
// customer keeps getting emails while the person who typed it thinks it's paused.
const activeUnclear = (raw: string) => {
  const v = raw.trim().toLowerCase();
  return !["", "on", "off", "yes", "active"].includes(v);
};

const CHECKED: [key: Parameters<typeof cell>[1], what: string][] = [
  ["due", "the automation can't read the due date, so nothing will be sent for it"],
  ["cycle", "the yearly restart can't read the cycle"],
  ["email", "the customer emails will fail"],
  ["maintEmail", "the safety-test email will fail"],
  ["price", "the quote and bill can't show a price"],
];

export function rowIssues(r: string[]): RowIssue[] {
  const okla = cell(r, "okla");
  const building = cell(r, "building") || okla;
  const out: RowIssue[] = [];
  const active = cell(r, "active");
  if (activeUnclear(active)) out.push({ key: `badactive:${okla}:${active}`, title: `Fix Active for ${building}: "${active}" still counts as ON (emails keep going) — type Off to pause, or leave it blank` });
  for (const [k, what] of CHECKED) {
    const p = fieldProblem(k, cell(r, k));
    if (p) out.push({ key: `bad${k}:${okla}:${cell(r, k)}`, title: `Fix ${building}: ${p} (${what})` });
  }
  const visit = cell(r, "visit");
  if ((visit === "Booked" || visit === "Inspected") && cell(r, "tripDay")) {
    const p = fieldProblem("tripDay", cell(r, "tripDay"));
    if (p) out.push({ key: `badtripDay:${okla}:${cell(r, "tripDay")}`, title: `Fix ${building}: ${p} (the report email can't go out)` });
  }
  // Paid with no sign of this year's inspection: the yearly restart would skip a year.
  if (cell(r, "paid") === "Paid" && visit !== "Inspected" && cell(r, "report") !== "Sent" && cell(r, "invoice") !== "Sent") {
    out.push({ key: `paidearly:${okla}`, title: `Fix ${building}: Paid is marked before this year's inspection — clear it, or the restart skips a year` });
  }
  return out;
}

// OK #s that appear on more than one row ("0990001" and "990001" count as the
// same): every email and bill would go out once per copy.
export function duplicateOklas(rows: string[][]): Set<string> {
  const seen: string[] = [];
  const dup = new Set<string>();
  for (const r of rows) {
    const o = cell(r, "okla");
    if (!o) continue;
    const first = seen.find((s) => sameOkla(s, o));
    if (first !== undefined) { dup.add(first); dup.add(o); } else seen.push(o);
  }
  return dup;
}
