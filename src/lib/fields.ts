import { daysBetween, isRealDay, okToday, parseDate } from "@/lib/dates";
import { moneyHint, parseMoney } from "@/lib/money";

// ONE set of rules for the elevator fields people type, used by every way in:
// the New elevator form (/api/elevators), the assistant's add/edit tools, and the
// step editor (/api/lifecycle). Before this each entry point checked a different
// subset, and the server took cycle "banana" / "0", due "2/30/2027" or
// "yesterday", and email "not an email" — an elevator with an unreadable due date
// silently never enters its cycle (no heads-up, no quote, ever). Stress test
// E3/L4, 2026-11-28. Returns a plain sentence for the person, or null if fine.
// Blank is always fine here (required-ness is checked by each form).

const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/i;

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

const RULES: Record<string, (v: string) => string | null> = {
  // "1", "2 yr", "Annual (1 yr)", "Res" — the app reads the first number; it must be 1–5.
  cycle: (v) => {
    if (/res/i.test(v)) return null;
    const n = v.match(/-?\d+/)?.[0];
    return n && +n >= 1 && +n <= 5 ? null : `Cycle: "${v}" — use 1, 2, 3 (years) or Res`;
  },
  due: (v) => dateProblem(v, "Due", 3 * 365, 6 * 365),
  tripDay: (v) => dateProblem(v, "Trip day", 366, 2 * 365),
  email: (v) => emailList(v, "Customer email"),
  maintEmail: (v) => emailList(v, "Maintenance email"),
  price: (v) => (parseMoney(v) === null ? moneyHint(v) : null),
  floors: (v) => (/^\d{1,3}$/.test(v) && +v >= 1 ? null : `Floors: "${v}" — a whole number like 4`),
  okla: (v) => (/^[A-Za-z0-9-]{1,20}$/.test(v) ? null : `OK #: "${v}" — letters and numbers only`),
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

// "0990001" and "990001" are the same OK # (Sheets drops the zero anyway).
export const sameOkla = (a: string, b: string) => a.trim().replace(/^0+(?=\d)/, "") === b.trim().replace(/^0+(?=\d)/, "");
