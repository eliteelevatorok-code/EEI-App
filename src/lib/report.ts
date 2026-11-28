import { driveFile } from "@/lib/google";
import { reportDateFromName } from "@/lib/reportName";
import { cell } from "@/lib/sheet";
import { parseMdy } from "@/lib/dates";

// The finished inspection report for an elevator's CURRENT visit.
//
// Finishing a report in the app saves the filled PDF to Drive, keeps its link on
// the row (col AO) and writes the visit date into Trip day. The Make automation's
// "report filed" email (to the customer and the state) attaches this file.
//
// It only counts if the file's name carries this visit's date
// ("Lawton City: Sep 11, 2026 (Civic Center).pdf" for Trip day 9/11/2026; old
// "report-990012-9-11-2026.pdf" names too — see reportName.ts) — so last year's
// report is never sent for this year's visit. Null = no finished report.
export async function finishedReport(row: string[], withBytes = false) {
  const link = cell(row, "reportFile");
  const trip = parseMdy(cell(row, "tripDay"));
  if (!link || !trip) return null;
  const file = await driveFile(link, withBytes);
  const named = file ? reportDateFromName(file.name) : null;
  if (!file || !named) return null;
  const sameDay = named.month === trip.mo && named.day === trip.d && named.year === trip.y;
  return sameDay ? file : null;
}
