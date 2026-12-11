import { randomBytes } from "node:crypto";
import type { FastStepKey } from "@/lib/fasttrack";
import { ensureColumns, readRange, writeCells } from "@/lib/google";
import { letter } from "@/lib/layout";

// The dashboard's Elevators tab — the ONE place that knows which column holds
// what. Row 1 is the header row; elevators start on row 2. Everything else in the
// app reads and writes cells by NAME through the helpers below, so if a column
// ever moves, only the number here changes.
//
// Numbers are 0-based positions (A = 0, B = 1 … Z = 25, AA = 26 …), which is how
// a row comes back from the Sheets API. The Make automation also refers to
// columns by these same numbers (e.g. {{100.`29`}} = Paid). Each position's
// header name is in src/lib/layout.ts, which stops everything if a column moves.
export const TAB = "Elevators";
export const FIRST_ROW = 2;

export const COL = {
  // who and what (A–R), filled when an elevator is added
  okla: 0, building: 1, area: 2, city: 3, account: 4, contact: 5, email: 6, phone: 7,
  maintCo: 8, maintContact: 9, maintEmail: 10, maintPhone: 11, type: 12, floors: 13,
  cycle: 14, price: 15, moneyPath: 16, due: 17,
  // the customer lifecycle (S–AE), one status cell per stage
  twoMoEmail: 18, quote: 19, po: 20, scheduling: 21, maintConfirm: 22, accessReminder: 23,
  visit: 24, tripDay: 25, report: 26, invoice: 27, followUps: 28, paid: 29, newTimer: 30,
  // notes (AF; a finished report adds its field notes) and the sheet's own
  // "Next action" formula (AG — the app never writes it)
  notes: 31, nextAction: 32,
  // app/automation bookkeeping (AH–AP), then the state-form details (AQ–BK)
  token: 33, // random code in every emailed link (/po, /maint, /pay) — the only "login" those pages use
  poNumber: 34, poFile: 35, // from the customer's PO form
  invoiceId: 36, // QuickBooks invoice id
  active: 37, // on/off switch for this elevator ("Off" pauses it)
  safetyTest: 38, safetyTestDate: 39, // passing safety test in the last 12 months? Yes/No + its date (see records.ts)
  reportFile: 40, // Drive link to the latest finished report
  invoiceDate: 41, // day the invoice went out (AP) — the payment reminder waits 30 days from it
  // details for the state form (AQ–BK) — see src/lib/tech.ts
  serial: 42, permit: 43, manufacturer: 44, capacity: 45, speed: 46, rise: 47, openings: 48, landings: 49,
  deviceType: 50, machineType: 51, installedYear: 52, codeYear: 53, entityType: 54,
  owner: 55, ownerAddress: 56, ownerCity: 57, ownerState: 58, ownerZip: 59,
  locationAddress: 60, locationZip: 61, county: 62,
  // BL: Drive link to the most recent finished report, for the profile's "Last
  // report" button. Unlike reportFile (AO), the yearly reset never clears it.
  lastReport: 63,
  // BM–BQ: fast track — each pre-visit step's own early time (ISO UTC, stored as
  // plain text). The automation sends that step at the first check (every 15 min) after
  // its time and clears just that cell. See src/lib/fasttrack.ts.
  ftHeadsUp: 64, ftQuote: 65, ftSafety: 66, ftScheduling: 67, ftAccess: 68,
  // BR–BS: the Calendly booking (see src/lib/booking.ts) — the booked time (ISO
  // UTC) and the Calendly event's address (to match a cancellation back).
  bookedAt: 69, bookingEvent: 70,
  // BT: when this cycle's scheduling email went out — "sent <ISO UTC>" (the word
  // keeps Sheets from turning it into a date). Written by Make (#8) and by
  // writeRow whenever Scheduling is set. A Calendly booking only counts if it was
  // made after this (src/lib/booking.ts).
  schedSentAt: 71,
  // BU–BX: more state-form details (see src/lib/tech.ts) — boxes Robert fills on
  // every report that the original AQ–BK set didn't cover.
  natureOfBusiness: 72, hoistwayLocation: 73, deviceLocation: 74, ownerAttention: 75,
  // BY: "Sent" once the "you still need to pick a day" reminder has gone out —
  // Make sends it 14 days after the scheduling email if no visit is booked
  // (Robert, 2026-10-29). Cleared by the yearly reset and whenever Scheduling is set.
  bookingNudge: 76,
  // BZ: the folder Robert filed this elevator under (the app only — Make never
  // reads it). Appended after BY; never insert or move columns (AG is a formula).
  folder: 77,
} as const;
export type Col = keyof typeof COL;

// Which column holds each fast-track step's time.
export const FAST_COL: Record<FastStepKey, Col> = {
  "heads-up": "ftHeadsUp", quote: "ftQuote", safety: "ftSafety", scheduling: "ftScheduling", access: "ftAccess",
};

export { letter };
const LAST = letter(COL.folder); // read this far to get every column the app uses

// One trimmed cell from a row that was read from the sheet.
export const cell = (row: string[], c: Col) => (row[COL[c]] ?? "").trim();

// Every elevator row (A..BZ). Array index i is sheet row FIRST_ROW + i.
export const readRows = () => readRange(`${TAB}!A${FIRST_ROW}:${LAST}`);

// One elevator row (A..BK), or [] if it's blank or past the end of the sheet.
export async function readRow(row: number): Promise<string[]> {
  if (!Number.isInteger(row) || row < FIRST_ROW) return [];
  try {
    return (await readRange(`${TAB}!A${row}:${LAST}${row}`))[0] ?? [];
  } catch (err) {
    // Google refuses rows beyond the sheet's size ("exceeds grid limits") — that's just "no elevator here".
    if (/grid limits/i.test(err instanceof Error ? err.message : "")) return [];
    throw err;
  }
}

// Before writing to a row: make sure it's the RIGHT elevator. The phone keeps a
// saved copy of the list (row numbers included); if someone inserts or deletes a
// row in the sheet, those numbers shift. So when the app says which elevator
// (`okla`), check that row still holds it — and if not, find where it moved.
// No elevator at all (blank line / past the end) → NoSuchRow, so nothing
// creates a half-filled "phantom" elevator. Returns the row to write to.
export async function requireElevatorRow(row: number, okla?: string): Promise<number> {
  const r = await readRow(row);
  const want = (okla ?? "").trim();
  if (want && cell(r, "okla") !== want) {
    const i = (await readRows()).findIndex((x) => cell(x, "okla") === want);
    if (i === -1) throw new NoSuchRow(`OK # ${want} isn't on the dashboard any more.`);
    return FIRST_ROW + i;
  }
  if (!cell(r, "okla")) throw new NoSuchRow(`There's no elevator on row ${row}.`);
  return row;
}
export class NoSuchRow extends Error {}

// For the Make calls that name a row (?row=N, optionally &okla=…). Make reads
// the sheet at the start of a run and calls once per row; a row inserted or
// deleted meanwhile shifts every number after it, and "bill row 7" would bill
// the wrong elevator (stress test B3). With okla, the row is checked and
// re-found by OK # (requireElevatorRow). Without it, behaves as before.
export async function rowForMake(row: number, okla: string | null): Promise<number> {
  return okla?.trim() ? requireElevatorRow(row, okla) : row;
}

// Write any number of cells on one row in a single request, by column name.
export const writeRow = (row: number, values: Partial<Record<Col, string>>) => {
  // Setting Scheduling (by hand, the assistant, …) also stamps or clears when it was sent.
  const v = { ...values };
  if ("scheduling" in v && !("schedSentAt" in v)) v.schedSentAt = v.scheduling === "Sent" ? schedStamp() : "";
  if ("scheduling" in v && !("bookingNudge" in v)) v.bookingNudge = ""; // a new scheduling email gets its own reminder
  return writeCells(Object.entries(v).map(([c, x]) => [`${TAB}!${letter(COL[c as Col])}${row}`, x ?? ""]));
};
// "sent 2026-10-15T23:00:00Z" ↔ the moment.
export const schedStamp = (d = new Date()) => `sent ${d.toISOString().replace(/\.\d+Z$/, "Z")}`;
export const schedSentTime = (s: string) => {
  const t = Date.parse(s.replace(/^sent\s+/, ""));
  return Number.isNaN(t) ? null : t;
};

// The Folder column (BZ) sits after the old last column, so an older sheet has
// no header there — and may not even have the column. The first time a folder is
// saved, add the column if the tab is too narrow and write the "Folder" header.
// Remembered for the life of the server, so it's checked once.
let folderHeaderOk = false;
export async function ensureFolderHeader(): Promise<void> {
  if (folderHeaderOk) return;
  const a1 = `${TAB}!${letter(COL.folder)}1`;
  let have = "";
  try {
    have = (await readRange(a1))[0]?.[0] ?? "";
  } catch (err) {
    if (!/grid limits/i.test(err instanceof Error ? err.message : "")) throw err; // column not in the tab yet
  }
  if (!have.trim()) {
    await ensureColumns(TAB, COL.folder + 1);
    await writeCells([[a1, "Folder"]]);
  }
  folderHeaderOk = true;
}
export const resetFolderHeaderCheck = () => { folderHeaderOk = false; }; // tests only

// Find the elevator whose link token matches. Used by the public pages opened
// from emails (/po, /maint, /pay, /api/report). Null if the token is unknown.
export async function findByToken(token: string): Promise<{ row: number; cells: string[] } | null> {
  const t = token.trim();
  // Every real code is 32 hex characters (randomBytes(16)); anything else can't
  // match, so don't spend one of Google's ~60 reads a minute finding that out.
  if (!isLinkToken(t)) return null;
  const rows = await readRows();
  const i = rows.findIndex((r) => cell(r, "token") === t);
  return i === -1 ? null : { row: FIRST_ROW + i, cells: rows[i] };
}

export const newLinkToken = () => randomBytes(16).toString("hex");
export const isLinkToken = (t: string) => /^[0-9a-f]{32}$/i.test(t);

// Every elevator needs a link token (the code inside every emailed link). The
// app's New elevator form makes one, but a row typed straight into the sheet has
// none — so any missing ones are filled here. Called at the start of every
// automation run (/api/switches/master); the automation's emails that carry a
// link also wait for the token, so a hand-typed elevator never gets a dead link.
// One caller only, so two runs can't hand the same row different tokens.
//
// Same pass: an Active cell typed as "off", "OFF", " Off " … is rewritten as
// exactly "Off". The app treats any of those as paused, but the automation's
// filters only match "Off" exactly — so without this, a hand-typed "off" would
// pause the app's side while the automation kept sending (Robert, 2026-10-28).
export async function fillMissingTokens(): Promise<number> {
  const rows = await readRows();
  const cells: [string, string][] = [];
  rows.forEach((r, i) => {
    if (cell(r, "okla") && !cell(r, "token")) cells.push([`${TAB}!${letter(COL.token)}${FIRST_ROW + i}`, newLinkToken()]);
    const active = r[COL.active] ?? "";
    if (active !== "Off" && active.trim().toLowerCase() === "off") cells.push([`${TAB}!${letter(COL.active)}${FIRST_ROW + i}`, "Off"]);
  });
  await writeCells(cells);
  return cells.length;
}
