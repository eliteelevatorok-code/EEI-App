import { VIOLATIONS } from "@/lib/violations";

// Ranking for the picker's "Most used" pane. Kept apart from violationUse.ts
// (which talks to the sheet) so the phone's screen can use it.

export type Ranked = { raw: string; count: number };

// Most used first; ties keep Robert's list order. Only violations used at least
// once on a filed report, and only ones still on the list.
export function rankMostUsed(counts: Record<string, number>, list: string[] = VIOLATIONS): Ranked[] {
  return list
    .map((raw, i) => ({ raw, count: counts[raw] ?? 0, i }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count || a.i - b.i)
    .map(({ raw, count }) => ({ raw, count }));
}
