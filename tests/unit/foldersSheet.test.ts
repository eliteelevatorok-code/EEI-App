import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  readRange: vi.fn<(range: string) => Promise<string[][]>>(async () => []),
  writeCells: vi.fn<(cells: [string, string][]) => Promise<void>>(async () => {}),
  ensureColumns: vi.fn<(tab: string, count: number) => Promise<void>>(async () => {}),
  appendRow: vi.fn<(range: string, values: string[]) => Promise<number | null>>(async () => 9),
}));
vi.mock("@/lib/google", () => ({
  readRange: m.readRange, writeCells: m.writeCells, ensureColumns: m.ensureColumns, appendRow: m.appendRow, writeCell: vi.fn(),
}));
vi.mock("@/lib/advance", () => ({ afterWrite: vi.fn(async () => {}) }));

import { COL, ensureFolderHeader, resetFolderHeaderCheck } from "@/lib/sheet";
import { ELEVATOR_HEADERS, layoutProblems, letter } from "@/lib/layout";
import { appendElevator } from "@/lib/roster";

describe("Folder column", () => {
  beforeEach(() => { vi.clearAllMocks(); resetFolderHeaderCheck(); m.readRange.mockResolvedValue([]); });

  it("is appended after the old last column (BY) and has a header slot", () => {
    expect(letter(COL.bookingNudge)).toBe("BY");
    expect(letter(COL.folder)).toBe("BZ");
    expect(COL.folder).toBe(COL.bookingNudge + 1);
    expect(ELEVATOR_HEADERS[COL.folder]).toBe("Folder");
  });

  it("an older sheet without the Folder header is not 'moved columns'", () => {
    expect(layoutProblems(ELEVATOR_HEADERS.slice(0, COL.folder) as unknown as string[])).toEqual([]);
  });

  it("writes the header (and adds the column) when it's missing", async () => {
    m.readRange.mockRejectedValueOnce(new Error("Range (Elevators!BZ1) exceeds grid limits. Max columns: 77"));
    await ensureFolderHeader();
    expect(m.ensureColumns).toHaveBeenCalledWith("Elevators", COL.folder + 1);
    expect(m.writeCells).toHaveBeenCalledWith([["Elevators!BZ1", "Folder"]]);
  });

  it("writes the header when the column exists but is blank", async () => {
    await ensureFolderHeader();
    expect(m.writeCells).toHaveBeenCalledWith([["Elevators!BZ1", "Folder"]]);
  });

  it("leaves an existing header alone, and checks only once", async () => {
    m.readRange.mockResolvedValue([["Folder"]]);
    await ensureFolderHeader();
    await ensureFolderHeader();
    expect(m.writeCells).not.toHaveBeenCalled();
    expect(m.readRange).toHaveBeenCalledTimes(1);
  });

  it("passes on any other error", async () => {
    m.readRange.mockRejectedValueOnce(new Error("quota"));
    await expect(ensureFolderHeader()).rejects.toThrow("quota");
  });

  it("saves a new elevator's folder in column BZ of its row", async () => {
    await appendElevator({
      okla: "990002", building: "Casady", area: "", city: "", account: "Casady", contact: "", email: "", phone: "",
      maintCo: "", maintContact: "", maintEmail: "", maintPhone: "", type: "", floors: "", cycle: "", price: "", moneyPath: "", due: "",
      folder: "Schools",
    });
    const cells = m.writeCells.mock.calls[0][0];
    expect(cells).toContainEqual(["Elevators!BZ9", "Schools"]);
    // nothing but the link code, details and folder is written: no lifecycle cell starts "sent" or "paid"
    expect(cells.map(([a]) => a.replace(/\d+$/, "")).sort()).toEqual(["Elevators!AH", "Elevators!BZ"]);
  });
});
