import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ row: [] as string[], writeRow: vi.fn(async () => {}) }));
vi.mock("@/lib/google", () => ({ writeCell: vi.fn(), writeCells: vi.fn() }));
vi.mock("@/lib/sheet", async (orig) => ({
  ...(await orig<typeof import("@/lib/sheet")>()),
  requireElevatorRow: async (r: number) => r,
  readRow: async () => m.row,
  writeRow: m.writeRow,
}));
import { COL } from "@/lib/sheet";
import { POST } from "@/app/api/elevators/update/route";

const save = (values: Record<string, string>, from?: Record<string, string>) =>
  POST(new Request("http://x/api/elevators/update", { method: "POST", body: JSON.stringify({ row: 5, okla: "990001", values, from }) }));

describe("/api/elevators/update", () => {
  beforeEach(() => { vi.clearAllMocks(); m.row = []; m.row[COL.okla] = "990001"; });
  it("refuses a junk phone", async () => {
    expect((await save({ phone: "abc" })).status).toBe(400);
    expect(m.writeRow).not.toHaveBeenCalled();
  });
  it("refuses a junk due date", async () => {
    expect((await save({ due: "2/30/2027" })).status).toBe(400);
    expect(m.writeRow).not.toHaveBeenCalled();
  });
  it("saves a valid contact update", async () => {
    expect((await save({ email: "pat@example.com", phone: "4052139779" })).status).toBe(200);
    expect(m.writeRow).toHaveBeenCalledTimes(1);
  });
  it("refuses a stale tab overwrite", async () => {
    m.row[COL.email] = "new@example.com";
    expect((await save({ email: "other@example.com" }, { email: "old@example.com" })).status).toBe(409);
    expect(m.writeRow).not.toHaveBeenCalled();
  });
});
