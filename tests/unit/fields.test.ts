import { beforeEach, describe, expect, it, vi } from "vitest";
import { fieldProblem, firstProblem, sameOkla } from "@/lib/fields";
import { addDays, okToday, toIso } from "@/lib/dates";

const inDays = (n: number) => toIso(addDays(okToday(), n));

describe("shared field rules (stress test E3/L4)", () => {
  it.each([
    ["cycle", "banana"], ["cycle", "0"], ["cycle", "-1"], ["cycle", "12"],
    ["due", "2/30/2027"], ["due", "yesterday"], ["due", "13/45/2026"], ["due", "1/1/1900"],
    ["email", "not an email"], ["email", "a@b"], ["email", "a@example.com, nope"],
    ["maintEmail", "x@y"], ["price", "350 x2"], ["floors", "many"], ["floors", "0"], ["okla", "99 00 01"],
    ["tripDay", "1/1/1900"], ["tripDay", "1/1/2099"],
  ])("refuses %s = %j", (k, v) => expect(fieldProblem(k, v)).toMatch(/\S/));

  it.each([
    ["cycle", "1"], ["cycle", "2 yr"], ["cycle", "Res"], ["due", "12/23/2026"], ["due", inDays(400)],
    ["email", "pat@example.com"], ["email", "a@example.com, b@example.org"], ["price", "$1,250"],
    ["floors", "4"], ["okla", "990001"], ["tripDay", inDays(3)], ["building", "anything 🏢"], ["email", ""],
  ])("accepts %s = %j", (k, v) => expect(fieldProblem(k, v)).toBeNull());

  it("firstProblem names the first bad field", () => {
    expect(firstProblem({ okla: "990001", cycle: "banana", email: "x" })).toMatch(/^Cycle/);
  });
  it("leading zeros are the same OK # (E2)", () => {
    expect(sameOkla("0990001", "990001")).toBe(true);
    expect(sameOkla("990001", "990010")).toBe(false);
  });
});

// The step editor: Paid before the inspection (L1) and absurd trip days (L4).
const m = vi.hoisted(() => ({ row: [] as string[], writeCell: vi.fn(async () => {}) }));
vi.mock("@/lib/google", () => ({ writeCell: m.writeCell }));
vi.mock("@/lib/sheet", async (orig) => ({
  ...(await orig<typeof import("@/lib/sheet")>()),
  requireElevatorRow: async (r: number) => r,
  readRow: async () => m.row,
  writeRow: vi.fn(),
}));
import { COL } from "@/lib/sheet";
import { POST } from "@/app/api/lifecycle/route";
import { LIFECYCLE_DEFS } from "@/lib/roster";

const colOf = (key: string) => LIFECYCLE_DEFS.find((d) => d.key === key)!.col;
const tap = (key: string, value: string) =>
  POST(new Request("http://x/api/lifecycle", { method: "POST", body: JSON.stringify({ row: 5, okla: "990001", col: colOf(key), value }) }));

describe("/api/lifecycle", () => {
  beforeEach(() => { vi.clearAllMocks(); m.row = []; m.row[COL.okla] = "990001"; });
  it("refuses Paid before the inspection (it would start next year's cycle)", async () => {
    const res = await tap("paid", "Paid");
    expect(res.status).toBe(409);
    expect(m.writeCell).not.toHaveBeenCalled();
  });
  it("allows Paid once inspected", async () => {
    m.row[COL.visit] = "Inspected";
    expect((await tap("paid", "Paid")).status).toBe(200);
    expect(m.writeCell).toHaveBeenCalledTimes(1);
  });
  it("clearing Paid is always allowed", async () => {
    expect((await tap("paid", "")).status).toBe(200);
  });
  it("refuses a trip day in 1900", async () => {
    const res = await tap("tripDay", "1900-01-01");
    expect(res.status).toBe(400);
    expect(m.writeCell).not.toHaveBeenCalled();
  });
});
