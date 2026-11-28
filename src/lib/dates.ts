// Calendar dates, in the two ways the app writes them:
//   "9/28/2026"   M/D/YYYY   — the dashboard's format (Due, Trip day, …)
//   "2026-09-28"  YYYY-MM-DD — what a date picker sends
// A date here is just a day on the calendar: no time of day, no time zone.
// Safe to use in the browser and on the server.

export type Ymd = { y: number; mo: number; d: number };

const MDY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;

// "9/28/2026" → { y: 2026, mo: 9, d: 28 }. Shape only: "2/30/2026" passes (see isRealDay).
export function parseMdy(s: string): Ymd | null {
  const m = s.match(MDY);
  return m ? { y: +m[3], mo: +m[1], d: +m[2] } : null;
}
// "2026-09-28" (or "2026-9-28") → { y: 2026, mo: 9, d: 28 }. Shape only.
export function parseIso(s: string): Ymd | null {
  const m = s.match(ISO);
  return m ? { y: +m[1], mo: +m[2], d: +m[3] } : null;
}
// Either format.
export const parseDate = (s: string): Ymd | null => parseMdy(s) ?? parseIso(s);

// True when the month and day exist (no 2/30, no 13/1).
export function isRealDay({ y, mo, d }: Ymd): boolean {
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
export const yyyy = (y: number) => String(y).padStart(4, "0");
// { 2026, 9, 28 } → "2026-09-28"
export const toIso = ({ y, mo, d }: Ymd) => `${yyyy(y)}-${pad2(mo)}-${pad2(d)}`;
// { 2026, 9, 28 } → "09/2026" (the state form's test-date format)
export const toMonthYear = ({ y, mo }: Ymd) => `${pad2(mo)}/${yyyy(y)}`;

// A date as a comparable number: { 2026, 9, 28 } → 20260928.
export const dayNum = ({ y, mo, d }: Ymd) => y * 10000 + mo * 100 + d;
export const fromDayNum = (n: number): Ymd => ({ y: Math.floor(n / 10000), mo: Math.floor(n / 100) % 100, d: n % 100 });
// "9/28/2026" or "2026-09-28" → 20260928; 0 if it can't be read.
export function dayNumOf(s: string): number {
  const p = parseDate(s);
  return p ? dayNum(p) : 0;
}

// A date plus (or minus) some days; rolls over months and years.
export function addDays({ y, mo, d }: Ymd, days: number): Ymd {
  const t = new Date(Date.UTC(y, mo - 1, d + days));
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
// Whole days from one date to another (negative when `to` is earlier).
export const daysBetween = (from: Ymd, to: Ymd) =>
  Math.round((Date.UTC(to.y, to.mo - 1, to.d) - Date.UTC(from.y, from.mo - 1, from.d)) / 86400000);

// Today in Oklahoma (the server runs on UTC). isoToday is what a date picker uses.
export const isoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
export const okToday = (): Ymd => parseIso(isoToday())!;
export const todayNum = () => dayNum(okToday());
