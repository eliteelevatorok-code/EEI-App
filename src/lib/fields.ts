import { daysBetween, isRealDay, okToday, parseDate } from "@/lib/dates";
import { moneyHint, parseMoney } from "@/lib/money";

// ONE set of rules for the elevator fields people type, used by every way in:
// the New elevator form (/api/elevators), the assistant's add/edit tools, the
// step editor (/api/lifecycle), and the state-form / contact editors. Before
// this each entry point checked a different subset, and the server took cycle
// "banana" / "0", due "2/30/2027" or "yesterday", email "not an email", phone
// "abc", zip "abc", capacity -5, and installed year 9999. Returns a plain
// sentence for the person, or null if fine. Blank is always fine here
// (required-ness is checked by each form).

const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/i;
const ZIP = /^\d{5}(?:-\d{4})?$/;

// A date someone could actually mean for this field: real, and within
// `back` days ago … `ahead` days from today.
export function dateProblem(v: string, label: string, back: number, ahead: number): string | null {
  const p = parseDate(v);
  if (!p || !isRealDay(p)) return `${label}: "${v}" isn't a real date — use M/D/YYYY`;
  const off = daysBetween(okToday(), p);
  if (off < -back) return `${label}: ${v} is too far in the past`;
  if (off > ahead) return `${label}: ${v} is too far ahead`;
  return null;
}

// 10-digit US number, with or without punctuation, optional leading 1.
export function phoneProblem(v: string, label: string): string | null {
  const d = v.replace(/\D/g, "");
  const n = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  return n.length === 10 ? null : `${label}: "${v}" isn't a 10-digit US phone number`;
}

function zipProblem(v: string, label: string): string | null {
  return ZIP.test(v) ? null : `${label}: "${v}" isn't a US zip code (12345 or 12345-6789)`;
}

function positiveNumber(v: string, label: string): string | null {
  const n = Number(String(v).replace(/,/g, "").replace(/[^\d.-]/g, ""));
  // "2500 lbs" → 2500; "-5" or "0" or "abc" refused.
  if (!Number.isFinite(n) || n <= 0) return `${label}: "${v}" — use a positive number`;
  return null;
}

function yearProblem(v: string, label: string): string | null {
  const n = Number((v.match(/\d{4}/) || [])[0]);
  const max = okToday().y + 1;
  if (!n || n < 1880 || n > max) return `${label}: "${v}" — use a year between 1880 and ${max}`;
  return null;
}

const RULES: Record<string, (v: string) => string | null> = {
  // "1", "2 yr", "Annual (1 yr)", "Res" — the app reads the first number; it must be 1–5.
  cycle: (v) => {
    if (/res/i.test(v)) return null;
    const n = v.match(/-?\d+/)?.[0];
    return n && +n >= 1 && +n <= 5 ? null : `Cycle: "${v}" — use 1, 2, 3 (years) or Res`;
  },
  due: (v) => dateProblem(v, "Due", 3 * 365, 6 * 365),
  // Health checks allow a recorded inspection day up to a year back. Setting a
  // future booking's trip day is stricter (see tripDayProblem).
  tripDay: (v) => dateProblem(v, "Trip day", 366, 2 * 365),
  email: (v) => emailList(v, "Customer email"),
  maintEmail: (v) => emailList(v, "Maintenance email"),
  phone: (v) => phoneProblem(v, "Customer phone"),
  maintPhone: (v) => phoneProblem(v, "Maintenance phone"),
  price: (v) => (parseMoney(v) === null ? moneyHint(v) : null),
  floors: (v) => (/^\d{1,3}$/.test(v) && +v >= 1 ? null : `Floors: "${v}" — a whole number like 4`),
  okla: (v) => (/^[A-Za-z0-9-]{1,20}$/.test(v) ? null : `OK #: "${v}" — letters and numbers only`),
  serial: (v) => (v.replace(/[^A-Za-z0-9]/g, "").length >= 2 ? null : `Serial number: "${v}" — enter the elevator's serial`),
  locationZip: (v) => zipProblem(v, "Location zip"),
  ownerZip: (v) => zipProblem(v, "Owner zip"),
  capacity: (v) => positiveNumber(v, "Capacity (lbs)"),
  speed: (v) => positiveNumber(v, "Speed (FPM)"),
  openings: (v) => (/^\d{1,3}$/.test(v) && +v >= 1 ? null : `Openings: "${v}" — a whole number like 2`),
  landings: (v) => (/^\d{1,3}$/.test(v) && +v >= 1 ? null : `# of landings: "${v}" — a whole number like 5`),
  installedYear: (v) => yearProblem(v, "Installed year"),
  folder: (v) => (v.length <= 60 ? null : "Folder: keep the name under 60 characters"),
};

// One or more addresses separated by commas (Make's Gmail step takes a list).
function emailList(v: string, label: string): string | null {
  const bad = v.split(",").map((s) => s.trim()).find((s) => !EMAIL.test(s));
  return bad === undefined ? null : `${label}: "${bad}" doesn't look like an email address`;
}

export function fieldProblem(key: string, raw: string | null | undefined): string | null {
  const v = String(raw ?? "").trim();
  if (!v) return null;
  return RULES[key]?.(v) ?? null;
}

// First problem among several fields, or null.
export function firstProblem(values: Record<string, string | undefined>): string | null {
  for (const [k, v] of Object.entries(values)) {
    const p = fieldProblem(k, v);
    if (p) return p;
  }
  return null;
}

// Every problem among several fields, keyed by field name (for highlighting).
export function fieldProblems(values: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    const p = fieldProblem(k, v);
    if (p) out[k] = p;
  }
  return out;
}

// Trip day: a past date is only for recording an inspection that already
// happened (Visit is already Inspected, or the report is being finished).
// Otherwise it is blocked, same idea as a fast-track time in the past.
export function tripDayProblem(v: string, recordingInspection: boolean): string | null {
  const basic = dateProblem(v, "Trip day", recordingInspection ? 366 : 0, 2 * 365);
  if (basic) {
    if (!recordingInspection && /past/i.test(basic)) {
      return `Trip day: ${v} is in the past — only use a past date to record an inspection that already happened`;
    }
    return basic;
  }
  return null;
}

// "0990001" and "990001" are the same OK # (Sheets drops the zero anyway).
export const sameOkla = (a: string, b: string) => a.trim().replace(/^0+(?=\d)/, "") === b.trim().replace(/^0+(?=\d)/, "");
