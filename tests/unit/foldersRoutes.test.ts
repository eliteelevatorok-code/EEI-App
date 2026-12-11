import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  appendElevator: vi.fn<(f: Record<string, string>) => Promise<number | null>>(async () => 12),
  findRowByOkla: vi.fn<(okla: string) => Promise<number | null>>(async () => null),
  ensureFolderHeader: vi.fn(async () => {}),
  writeRow: vi.fn<(row: number, values: Record<string, string>) => Promise<void>>(async () => {}),
}));
vi.mock("@/lib/google", () => ({ writeCell: vi.fn(), writeCells: vi.fn() }));
vi.mock("@/lib/advance", () => ({ afterWrite: vi.fn(async () => {}) }));
vi.mock("@/lib/roster", () => ({ appendElevator: m.appendElevator, findRowByOkla: m.findRowByOkla }));
vi.mock("@/lib/sheet", async (orig) => ({
  ...(await orig<typeof import("@/lib/sheet")>()),
  requireElevatorRow: async (r: number) => r,
  readRow: async () => [],
  writeRow: m.writeRow,
  ensureFolderHeader: m.ensureFolderHeader,
}));
import { POST as create } from "@/app/api/elevators/route";
import { POST as update } from "@/app/api/elevators/update/route";

const post = (fn: typeof create, body: unknown) => fn(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
const base = { okla: "990002", building: "Casady School", account: "Casady", contact: "Rick Provost" };

describe("/api/elevators with a folder (Copy to new elevator)", () => {
  beforeEach(() => vi.clearAllMocks());
  it("creates the copy through the normal path, with its folder", async () => {
    const r = await post(create, { ...base, folder: "Schools", visit: "Booked", paid: "Paid", twoMoEmail: "Sent" });
    expect(r.status).toBe(200);
    expect(m.ensureFolderHeader).toHaveBeenCalledTimes(1);
    const saved = m.appendElevator.mock.calls[0][0];
    expect(saved.folder).toBe("Schools");
    // lifecycle values smuggled into the request are never saved
    expect(Object.keys(saved)).not.toContain("visit");
    expect(Object.keys(saved)).not.toContain("paid");
    expect(Object.keys(saved)).not.toContain("twoMoEmail");
  });
  it("still refuses a duplicate OK #", async () => {
    m.findRowByOkla.mockResolvedValueOnce(5);
    expect((await post(create, { ...base, folder: "Schools" })).status).toBe(409);
    expect(m.appendElevator).not.toHaveBeenCalled();
  });
  it("still requires OK #, building and account", async () => {
    expect((await post(create, { okla: "", building: "x", account: "y" })).status).toBe(400);
  });
  it("doesn't touch the header when there's no folder", async () => {
    await post(create, base);
    expect(m.ensureFolderHeader).not.toHaveBeenCalled();
  });
  it("refuses a very long folder name", async () => {
    expect((await post(create, { ...base, folder: "x".repeat(70) })).status).toBe(400);
  });
});

describe("/api/elevators/update folder", () => {
  beforeEach(() => vi.clearAllMocks());
  const move = (folder: string) => post(update, { row: 5, okla: "990001", values: { folder } });
  it("moves an elevator into a folder", async () => {
    expect((await move("Schools")).status).toBe(200);
    expect(m.ensureFolderHeader).toHaveBeenCalledTimes(1);
    expect(m.writeRow).toHaveBeenCalledWith(5, { folder: "Schools" });
  });
  it("takes it out of its folder (blank)", async () => {
    expect((await move("")).status).toBe(200);
    expect(m.writeRow).toHaveBeenCalledWith(5, { folder: "" });
  });
});
