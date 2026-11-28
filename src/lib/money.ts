// One reader for every money amount on the dashboard (the Price column, the
// Payments / Unpaid bills tabs). Strict on purpose: the old readers deleted every
// character that wasn't a digit or a dot, so "350 x2" became $3,502, "$350 (2 cars)"
// became $3,502 and "$1.250,00" became $1.25 — and that amount went onto a real
// QuickBooks invoice (stress test B2, 2026-11-28).
//
// Accepted: 350 · 350.5 · 350.00 · $350 · $1,250 · $1,250.00 · "1,250 USD".
// Anything else (words, two numbers, European commas, negatives) → null, and the
// caller says "the price isn't a plain amount" instead of guessing.
const MONEY = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(?:usd)?$/i;

export function parseMoney(raw: string | null | undefined): number | null {
  const s = String(raw ?? "").trim();
  const m = MONEY.exec(s);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, "") + (m[2] ? "." + m[2] : ""));
  return Number.isFinite(n) ? n : null;
}

// For totals and logs where a blank or unreadable amount simply counts as 0.
export const moneyOr0 = (raw: string | null | undefined) => parseMoney(raw) ?? 0;

// Shown to whoever typed it (form, assistant, alert).
export const moneyHint = (raw: string) => `"${raw}" isn't a plain amount — type just the price, like 350 or $1,250.00`;
