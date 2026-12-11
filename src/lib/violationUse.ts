import { appendRow, ensureTab, readRange, writeCells } from "@/lib/google";
import { VIOLATIONS } from "@/lib/violations";

// "Most used" violations: how often Robert has put each violation on a FILED
// report.
//
// Where the history lives: filed reports are saved to Drive as flattened PDFs,
// and the dashboard keeps only a link to each one, so nothing the app already
// stores lists a report's violations in a form that can be counted reliably.
// Instead, every time a report is finished in the app (/api/finalize) its list
// of violations is written to its own small tab on the dashboard,
// "Violation use" — one row per report (OK # + inspection date), with that
// report's violations as JSON. The tab is made the first time a report is
// finished. Re-finishing the same report (a correction) replaces its row, so it
// is never counted twice. The sheet is server-side, so the counts follow Robert
// to a new phone. Picks on a report that hasn't been finished don't count.
//
// Reports filed before this existed aren't counted (their violations are only
// printed on the PDFs).

export const USE_TAB = "Violation use";
const HEADER = ["Report", "OK #", "Inspection date", "Violations", "Filed at"];
const RANGE = `'${USE_TAB}'!A2:E`;

export type UseRow = { key: string; okla: string; date: string; items: string[] };

// One report = one elevator on one inspection date.
export const reportKey = (okla: string, date: string) => `${okla.trim()}|${date.trim()}`;

// The violations a filed report carries: list items only (older drafts could
// mark a list item as a recommendation or comment — those don't count), each
// once.
export function filedViolations(added: { raw?: unknown; kind?: unknown }[]): string[] {
  const out = new Set<string>();
  for (const a of added) {
    if (a?.kind === "R" || a?.kind === "C") continue;
    const raw = typeof a?.raw === "string" ? a.raw : "";
    if (VIOLATIONS.includes(raw)) out.add(raw);
  }
  return [...out];
}

export function parseUseRows(rows: string[][]): UseRow[] {
  const out: UseRow[] = [];
  for (const r of rows) {
    const key = (r[0] ?? "").trim();
    if (!key || key === HEADER[0]) continue;
    let items: string[] = [];
    try {
      const v = JSON.parse(r[3] ?? "[]");
      if (Array.isArray(v)) items = v.filter((x): x is string => typeof x === "string");
    } catch {
      /* a hand-edited row that isn't JSON counts for nothing */
    }
    out.push({ key, okla: (r[1] ?? "").trim(), date: (r[2] ?? "").trim(), items });
  }
  return out;
}

// Count, for each violation, how many filed reports carry it. A report listed
// twice (two finishes racing) counts once: the last row wins.
export function countUse(rows: UseRow[]): Record<string, number> {
  const byKey = new Map<string, UseRow>();
  for (const r of rows) byKey.set(r.key, r);
  const counts: Record<string, number> = {};
  for (const r of byKey.values()) for (const raw of new Set(r.items)) counts[raw] = (counts[raw] ?? 0) + 1;
  return counts;
}

const missingTab = (err: unknown) => /unable to parse range|not found/i.test(err instanceof Error ? err.message : String(err));

// The counts for the picker. No tab yet = no history yet.
export async function readUseCounts(): Promise<Record<string, number>> {
  let rows: string[][];
  try {
    rows = await readRange(RANGE);
  } catch (err) {
    if (missingTab(err)) return {};
    throw err;
  }
  return countUse(parseUseRows(rows));
}

// Remember a filed report's violations (replacing that report's earlier row).
export async function recordFiledReport(okla: string, date: string, items: string[]): Promise<void> {
  await ensureTab(USE_TAB, HEADER);
  const key = reportKey(okla, date);
  const values = [key, okla.trim(), date.trim(), JSON.stringify(items), new Date().toISOString()];
  const rows = await readRange(RANGE);
  const i = rows.findIndex((r) => (r[0] ?? "").trim() === key);
  if (i === -1) await appendRow(`'${USE_TAB}'!A:E`, values);
  else await writeCells(values.map((v, c) => [`'${USE_TAB}'!${"ABCDE"[c]}${i + 2}`, v] as [string, string]), true);
}
