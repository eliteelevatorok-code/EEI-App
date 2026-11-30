import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  elevators: [] as string[][],
  removed: [] as string[][],
  appendRow: vi.fn(async (range: string, values: string[]) => {
    if (range.includes("Removed")) {
      m.removed.push(values);
      return m.removed.length + 1;
    }
    m.elevators.push(values);
    return m.elevators.length + 1;
  }),
  deleteSheetRow: vi.fn(async (tab: string, row: number) => {
    const list = tab === "Removed" ? m.removed : m.elevators;
    list.splice(row - 2, 1);
  }),
  ensureTab: vi.fn(async () => {}),
  writeCells: vi.fn(async () => {}),
  readRange: vi.fn(async (range: string) => {
    if (range.includes("Removed")) return m.removed;
    if (range.includes("A2:A") || range.endsWith("!A2:A")) return m.elevators.map((r) => [r[0] ?? ""]);
    return m.elevators;
  }),
}));

vi.mock("@/lib/google", () => ({
  appendRow: m.appendRow,
  deleteSheetRow: m.deleteSheetRow,
  ensureTab: m.ensureTab,
  readRange: m.readRange,
  writeCells: m.writeCells,
}));

const row = vi.hoisted(() => ({ cells: [] as string[] }));
vi.mock("@/lib/sheet", async (orig) => {
  const real = await orig<typeof import("@/lib/sheet")>();
  return {
    ...real,
    readRow: async () => row.cells,
  };
});

import { COL } from "@/lib/sheet";
import { archiveElevator, listRemoved, restoreElevator } from "@/lib/archive";

describe("archive / restore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    row.cells = [];
    row.cells[COL.okla] = "990099";
    row.cells[COL.building] = "Test Building";
    row.cells[COL.city] = "Tulsa";
    m.elevators = [];
    m.removed = [];
  });

  it("copies the row to Removed and deletes it from Elevators", async () => {
    await archiveElevator(5, "990099");
    expect(m.appendRow).toHaveBeenCalledTimes(1);
    expect(String(m.appendRow.mock.calls[0][0])).toContain("Removed");
    expect(m.appendRow.mock.calls[0][1][COL.okla]).toBe("990099");
    expect(m.deleteSheetRow).toHaveBeenCalledWith("Elevators", 5);
  });

  it("refuses to archive when the OK# no longer matches the row", async () => {
    await expect(archiveElevator(5, "990001")).rejects.toThrow(/isn't on this row/);
    expect(m.appendRow).not.toHaveBeenCalled();
  });

  it("lists archived elevators newest first", async () => {
    m.removed = [
      ["990011", "Old", "", "OKC"],
      ["990012", "New", "", "Tulsa"],
    ];
    const items = await listRemoved();
    expect(items.map((i) => i.okla)).toEqual(["990012", "990011"]);
  });

  it("restores an archived elevator and removes it from Removed", async () => {
    m.removed = [["990099", "Test Building", "", "Tulsa"]];
    const landed = await restoreElevator("990099");
    expect(landed).toBe(2);
    expect(m.appendRow.mock.calls[0][0]).toContain("Elevators");
    expect(m.deleteSheetRow).toHaveBeenCalledWith("Removed", 2);
  });

  it("refuses to restore an OK# that is already on Elevators", async () => {
    m.elevators = [["990099"]];
    m.removed = [["990099", "Test Building"]];
    await expect(restoreElevator("990099")).rejects.toMatchObject({ status: 409 });
    expect(m.deleteSheetRow).not.toHaveBeenCalled();
  });
});
