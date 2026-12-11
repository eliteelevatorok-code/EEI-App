import { appendRow, deleteSheetRow, ensureTab, readRange, writeCells } from "@/lib/google";
import { ELEVATOR_HEADERS, letter } from "@/lib/layout";
import { COL, TAB, cell, readRow } from "@/lib/sheet";

// Elevators that were taken out of the app live on a "Removed" tab (same
// columns as Elevators, plus when they were archived). Restore puts the row
// back. Nothing is hard-deleted.

export const REMOVED_TAB = "Removed";
// The Removed tab keeps its original layout (A–BY, then "Archived at" in BZ) so rows
// already parked there still read right. Columns added to Elevators after that
// (Folder, BZ) are not carried over — a restored elevator comes back with no folder.
const ARCHIVE_COLS = COL.bookingNudge + 1;
const ARCHIVE_HEADERS = ELEVATOR_HEADERS.slice(0, ARCHIVE_COLS);
const ARCHIVED_AT = letter(ARCHIVE_COLS);
const ELEV_LAST = letter(ARCHIVE_COLS - 1);

export type RemovedElevator = {
  row: number;
  okla: string;
  building: string;
  city: string;
  archivedAt: string;
};

let ready = false;

export async function ensureRemovedTab(): Promise<void> {
  if (ready) return;
  await ensureTab(REMOVED_TAB, ["OK #"]);
  await writeCells(
    [...ARCHIVE_HEADERS, "Archived at"].map((h, i) => [`'${REMOVED_TAB}'!${letter(i)}1`, h] as [string, string]),
    true,
  );
  ready = true;
}

function pad(values: string[], len: number): string[] {
  const out = values.slice(0, len);
  while (out.length < len) out.push("");
  return out;
}

// Move one Elevators row onto the Removed tab and delete it from Elevators.
export async function archiveElevator(row: number, okla: string): Promise<void> {
  const cells = await readRow(row);
  if (cell(cells, "okla") !== okla) throw new Error("That elevator isn't on this row anymore.");
  await ensureRemovedTab();
  const copy = pad(cells, ARCHIVE_COLS);
  // Next action is an ARRAYFORMULA on Elevators — don't store a stale value.
  copy[COL.nextAction] = "";
  copy.push(new Date().toISOString());
  await appendRow(`'${REMOVED_TAB}'!A:${ARCHIVED_AT}`, copy);
  await deleteSheetRow(TAB, row);
}

export async function listRemoved(): Promise<RemovedElevator[]> {
  await ensureRemovedTab();
  const rows = await readRange(`'${REMOVED_TAB}'!A2:${ARCHIVED_AT}`);
  const out: RemovedElevator[] = [];
  rows.forEach((r, i) => {
    const okla = String(r[COL.okla] ?? "").trim();
    if (!okla) return;
    out.push({
      row: i + 2,
      okla,
      building: String(r[COL.building] ?? "").trim(),
      city: String(r[COL.city] ?? "").trim(),
      archivedAt: String(r[ARCHIVE_COLS] ?? "").trim(),
    });
  });
  return out.reverse(); // newest first
}

// Put an archived elevator back on Elevators (as a new last row) and take it
// off Removed. Refuses if that OK# is already on Elevators.
export async function restoreElevator(okla: string): Promise<number> {
  const want = okla.trim();
  if (!want) throw new Error("Missing elevator");
  await ensureRemovedTab();
  const live = await readRange(`${TAB}!A${2}:A`);
  if (live.some((r) => String(r[0] ?? "").trim() === want)) {
    throw Object.assign(new Error(`${want} is already on the elevator list.`), { status: 409 });
  }
  const rows = await readRange(`'${REMOVED_TAB}'!A2:${ARCHIVED_AT}`);
  let found = -1;
  let values: string[] = [];
  rows.forEach((r, i) => {
    if (String(r[COL.okla] ?? "").trim() === want) {
      found = i + 2;
      values = pad(r, ARCHIVE_COLS);
    }
  });
  if (found < 2) throw Object.assign(new Error(`${want} isn't on the Removed tab.`), { status: 404 });
  values[COL.nextAction] = "";
  const row = await appendRow(`${TAB}!A:${ELEV_LAST}`, values);
  await deleteSheetRow(REMOVED_TAB, found);
  if (!row) throw new Error("Restored the row, but couldn't tell which line it landed on.");
  return row;
}
