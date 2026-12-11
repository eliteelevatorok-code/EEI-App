import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  readRange: vi.fn<(range: string) => Promise<string[][]>>(async () => []),
  writeCells: vi.fn<(cells: [string, string][], raw?: boolean) => Promise<void>>(async () => {}),
  appendRow: vi.fn<(range: string, values: string[]) => Promise<number | null>>(async () => 3),
  ensureTab: vi.fn<(title: string, header: string[]) => Promise<void>>(async () => {}),
}));
vi.mock("@/lib/google", () => ({ readRange: m.readRange, writeCells: m.writeCells, appendRow: m.appendRow, ensureTab: m.ensureTab }));

import { VIOLATIONS, STEPS } from "@/lib/violations";
import { rankMostUsed } from "@/lib/violationRank";
import { USE_TAB, countUse, filedViolations, parseUseRows, readUseCounts, recordFiledReport } from "@/lib/violationUse";

const [A, B, C, D] = VIOLATIONS;

describe("rankMostUsed", () => {
  it("lists used violations most often first, with their counts", () => {
    expect(rankMostUsed({ [C]: 2, [A]: 5, [D]: 1 })).toEqual([
      { raw: A, count: 5 },
      { raw: C, count: 2 },
      { raw: D, count: 1 },
    ]);
  });
  it("keeps Robert's list order for ties", () => {
    expect(rankMostUsed({ [D]: 3, [B]: 3, [A]: 3 }).map((x) => x.raw)).toEqual([A, B, D]);
  });
  it("leaves out never-used items and anything no longer on the list", () => {
    expect(rankMostUsed({ [B]: 1, "Made up item": 9, [C]: 0 })).toEqual([{ raw: B, count: 1 }]);
  });
  it("is empty when there's no history", () => {
    expect(rankMostUsed({})).toEqual([]);
  });
  it("the list still has all 128 items across the steps", () => {
    expect(STEPS.flatMap((s) => s.items)).toHaveLength(128);
  });
});

describe("counting filed reports", () => {
  it("counts only list violations, each once per report, not recommendations or comments", () => {
    expect(
      filedViolations([
        { raw: A, kind: "V" },
        { raw: A, kind: "V" },
        { raw: B, kind: "R" },
        { raw: C, kind: "C" },
        { raw: "typed something", kind: "V" },
        { raw: D },
      ]),
    ).toEqual([A, D]);
  });

  it("counts reports, not rows: a report listed twice counts once", () => {
    const rows = parseUseRows([
      ["990001|12/1/2026", "990001", "12/1/2026", JSON.stringify([A, B])],
      ["990002|12/2/2026", "990002", "12/2/2026", JSON.stringify([A])],
      ["990001|12/1/2026", "990001", "12/1/2026", JSON.stringify([A, C])],
      ["990003|12/3/2026", "990003", "12/3/2026", "not json"],
    ]);
    expect(countUse(rows)).toEqual({ [A]: 2, [C]: 1 });
  });

  it("no tab yet means no history", async () => {
    m.readRange.mockRejectedValueOnce(new Error("Unable to parse range: 'Violation use'!A2:E"));
    expect(await readUseCounts()).toEqual({});
  });
  it("other sheet errors are passed on", async () => {
    m.readRange.mockRejectedValueOnce(new Error("quota exceeded"));
    await expect(readUseCounts()).rejects.toThrow(/quota/);
  });
});

describe("recording a filed report", () => {
  beforeEach(() => vi.clearAllMocks());
  it("adds a row for a new report, making the tab if needed", async () => {
    m.readRange.mockResolvedValueOnce([]);
    await recordFiledReport("990001", "12/10/2026", [A, B]);
    expect(m.ensureTab).toHaveBeenCalledWith(USE_TAB, expect.arrayContaining(["Report", "Violations"]));
    expect(m.appendRow).toHaveBeenCalledTimes(1);
    const [range, values] = m.appendRow.mock.calls[0];
    expect(range).toBe("'Violation use'!A:E");
    expect(values.slice(0, 4)).toEqual(["990001|12/10/2026", "990001", "12/10/2026", JSON.stringify([A, B])]);
    expect(m.writeCells).not.toHaveBeenCalled();
  });
  it("re-finishing the same report replaces its row instead of adding one", async () => {
    m.readRange.mockResolvedValueOnce([
      ["990002|12/2/2026", "990002", "12/2/2026", "[]"],
      ["990001|12/10/2026", "990001", "12/10/2026", JSON.stringify([A])],
    ]);
    await recordFiledReport("990001", "12/10/2026", [A, C]);
    expect(m.appendRow).not.toHaveBeenCalled();
    expect(m.writeCells.mock.calls[0][0].map(([a1]) => a1)).toEqual([3, 3, 3, 3, 3].map((r, i) => `'Violation use'!${"ABCDE"[i]}${r}`));
    expect(m.writeCells.mock.calls[0][0][3][1]).toBe(JSON.stringify([A, C]));
  });
});
