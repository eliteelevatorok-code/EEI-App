// The Elevators tab is read and written BY COLUMN POSITION — by this app (COL in
// src/lib/sheet.ts) and by the Make automation ({{100.`29`}} = Paid). If someone
// inserts, deletes or drags a column in the sheet, every position after it
// shifts: the app would show the Area as the City, write "Inspected" into the
// wrong column, and Make would email the wrong address — silently.
//
// So before the app touches the Elevators tab it compares the header row with
// the names below (one per position, same order as COL). A column whose usual
// name now sits in a DIFFERENT position means the layout moved → the app stops
// reading and writing that tab, and the automation is held (see
// /api/switches/master) until the columns are put back. Renaming a header is
// fine: a name that isn't found anywhere is ignored. (Stress test, 2026-11-28.)
export const ELEVATOR_HEADERS = [
  "OK #", "Building", "Area", "City", "Account", "Contact", "Email", "Phone",
  "Maint. Co.", "Maint. Contact", "Maint. Email", "Maint. Phone", "Type", "Floors",
  "Cycle", "Price", "Money path", "Due",
  "2-mo email", "Quote", "PO", "Scheduling email", "Maint. confirm", "Access reminder",
  "Visit", "Trip day", "Report", "Invoice", "Follow-ups", "Paid", "Next year set up",
  "Notes", "Next action",
  "Link code (automatic, leave alone)", "PO #", "PO file", "QB Invoice ID", "Active",
  "Safety test passed (last 12 mo)", "Safety test date", "Report file", "Invoice date",
  "Serial #", "Permit #", "Manufacturer", "Capacity (lbs)", "Speed (FPM)", "Rise", "Openings", "# of landings",
  "Device type", "Machine type", "Installed year", "Code year", "Entity type",
  "Owner", "Owner address", "Owner city", "Owner state", "Owner zip",
  "Location address", "Location zip", "County", "Last report (Drive link)",
  "Fast track: heads-up at (UTC)", "Fast track: quote at (UTC)", "Fast track: safety Q at (UTC)",
  "Fast track: scheduling at (UTC)", "Fast track: access at (UTC)",
  "Booking: picked time (UTC)", "Booking: Calendly event", "Scheduling sent at (UTC)",
  "Nature of business", "Hoistway location", "Device location in hoistway", "Owner attention",
  "Booking reminder (automatic, leave alone)", "Folder",
] as const;

// 0 → "A", 25 → "Z", 26 → "AA", …
export function letter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const norm = (s: string) => String(s ?? "").toLowerCase().replace(/[^a-z0-9#]/g, "");

// Plain-English list of columns that moved ([] = layout is fine).
export function layoutProblems(header: string[]): string[] {
  const got = header.map(norm);
  const out: string[] = [];
  ELEVATOR_HEADERS.forEach((name, pos) => {
    const want = norm(name);
    if (got[pos] === want) return;
    const at = got.indexOf(want);
    if (at !== -1) out.push(`"${name}" is in column ${letter(at)} (the app and the automation expect column ${letter(pos)})`);
  });
  return out;
}

export class LayoutError extends Error {
  constructor(public problems: string[]) {
    super(
      `The Elevators tab's columns have moved — ${problems.slice(0, 2).join("; ")}${problems.length > 2 ? ` and ${problems.length - 2} more` : ""}. ` +
        "Nothing was read or written there. Put the columns back where they were (undo the insert/delete/move) and it starts working again.",
    );
    this.name = "LayoutError";
  }
}
