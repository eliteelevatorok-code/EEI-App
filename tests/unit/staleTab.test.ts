import { beforeEach, describe, expect, it, vi } from "vitest";

// Two tabs (or a tab and the automation) editing the same elevator.
const m = vi.hoisted(() => ({ row: [] as string[], writeCell: vi.fn(async () => {}), setTech: vi.fn(async () => {}) }));
vi.mock("@/lib/google", () => ({ writeCell: m.writeCell }));
vi.mock("@/lib/sheet", async (orig) => ({
  ...(await orig<typeof import("@/lib/sheet")>()),
  requireElevatorRow: async (r: number) => r,
  readRow: async () => m.row,
  writeRow: vi.fn(),
}));
vi.mock("@/lib/roster", async (orig) => ({ ...(await orig<typeof import("@/lib/roster")>()), setTechDetails: m.setTech }));
import { COL } from "@/lib/sheet";
import { LIFECYCLE_DEFS } from "@/lib/roster";
import { POST as lifecycle } from "@/app/api/lifecycle/route";
import { POST as details } from "@/app/api/details/route";

const col = (key: string) => LIFECYCLE_DEFS.find((d) => d.key === key)!.col;
const tap = (key: string, value: string, from?: string) =>
  lifecycle(new Request("http://x", { method: "POST", body: JSON.stringify({ row: 5, okla: "990001", col: col(key), value, from }) }));

beforeEach(() => { vi.clearAllMocks(); m.row = []; m.row[COL.okla] = "990001"; });

describe("step editor refuses to overwrite a change made elsewhere", () => {
  it("stale tab clearing a step the automation has since sent → 409, nothing written", async () => {
    m.row[COL.quote] = "Sent"; // Make sent the quote after this tab loaded (it showed blank)
    const r = await tap("quote", "", "");
    expect(r.status).toBe(409);
    expect((await r.json()).current).toBe("Sent");
    expect(m.writeCell).not.toHaveBeenCalled();
  });
  it("a fresh tab saves normally", async () => {
    m.row[COL.quote] = "Sent";
    expect((await tap("quote", "", "Sent")).status).toBe(200);
    expect(m.writeCell).toHaveBeenCalledTimes(1);
  });
  it("old callers without `from` still work", async () => {
    expect((await tap("quote", "Sent")).status).toBe(200);
  });
});

describe("state-form details refuse to overwrite another tab's edit", () => {
  const save = (values: Record<string, string>, from?: Record<string, string>) =>
    details(new Request("http://x", { method: "POST", body: JSON.stringify({ row: 5, okla: "990001", values, from }) }));
  it("field changed elsewhere → 409", async () => {
    m.row[COL.serial] = "B-2";
    expect((await save({ serial: "C-3" }, { serial: "A-1" })).status).toBe(409);
    expect(m.setTech).not.toHaveBeenCalled();
  });
  it("unchanged → saved", async () => {
    m.row[COL.serial] = "A-1";
    expect((await save({ serial: "C-3" }, { serial: "A-1" })).status).toBe(200);
    expect(m.setTech).toHaveBeenCalledTimes(1);
  });
});
