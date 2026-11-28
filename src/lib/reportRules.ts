import { daysBetween, isRealDay, isoToday, okToday, parseDate, parseMdy } from "@/lib/dates";

// Rules for a finished report, checked on the report screen and again by the
// server when it builds the PDF, so both always agree.

// No certificate (full or temporary) for a red-tagged, scrapped or inactive
// elevator — only when none of those is picked (Robert, 2026-10-28).
export const noCertificate = (condition: string) => condition === "Red Tag" || condition === "Scrapped" || condition === "Inactive";
// No next due date for any of them either (Inactive added by Robert, 2026-10-29).
export const noDueDate = noCertificate;

// A test date typed as MM/YYYY. Digits only, the slash goes in by itself, and it
// stops at 6 digits (a box that took any number of digits printed
// "10202265555" on a report — Robert, 2026-10-28).
export function typeMonthYear(v: string): string {
  if (/^\d{1,2}\/\d{0,4}$/.test(v)) return v; // already MM/YYYY-shaped (keeps a typed slash)
  const d = v.replace(/\D/g, "").slice(0, 6);
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
}

// What's wrong with a MM/YYYY test date, in plain words — "" when it's fine.
export function monthYearProblem(s: string): string {
  const m = s.trim().match(/^(\d{1,2})\/(\d{4})$/);
  if (!m || +m[1] < 1 || +m[1] > 12) return "use MM/YYYY, like 10/2026";
  const [ty, tm] = isoToday().split("-").map(Number);
  const y = +m[2], mo = +m[1];
  if (y < ty - 10) return "that's more than 10 years ago";
  if (y > ty || (y === ty && mo > tm)) return "that's in the future";
  return "";
}

// The inspection date must be a real day, not in the future, and not more than
// a year back. The server took 2031-06-01 and set the next due date to 2032
// (stress test, 2026-11-28). Returns a sentence, or "" if fine.
export function inspectionDateProblem(s: string): string {
  const p = parseDate(s.trim());
  if (!p || !isRealDay(p)) return "the inspection date isn't a real date";
  const off = daysBetween(okToday(), p);
  if (off > 0) return "the inspection date is in the future";
  if (off < -366) return "the inspection date is more than a year ago";
  return "";
}

// A full certificate and a temporary one are either/or — the report screen
// flips the other one off; the server holds an old draft or a direct call to
// the same rule, so the state form never shows both.
export const certConflict = (certIssue: string, tempCert?: string) => certIssue === "Yes" && !!tempCert && tempCert !== "No";

// Inspection date (M/D/YYYY) + cycle years ("Res" = 1). Feb 29 → Feb 28.
export function nextDue(dateText: string, cycle: string): string | undefined {
  const md = parseMdy(dateText);
  if (!md) return undefined;
  const years = /res/i.test(cycle) ? 1 : Math.max(1, parseInt(cycle, 10) || 1);
  return `${md.mo}/${md.mo === 2 && md.d === 29 ? 28 : md.d}/${md.y + years}`;
}
