import { beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, okToday, toIso } from "@/lib/dates";
import { certConflict, inspectionDateProblem } from "@/lib/reportRules";

describe("report rules", () => {
  it("refuses a future, unreal or year-old inspection date", () => {
    expect(inspectionDateProblem("2031-06-01")).toMatch(/future/);
    expect(inspectionDateProblem(toIso(addDays(okToday(), 1)))).toMatch(/future/);
    expect(inspectionDateProblem("2026-02-30")).toMatch(/real/);
    expect(inspectionDateProblem(toIso(addDays(okToday(), -400)))).toMatch(/year/);
    expect(inspectionDateProblem(toIso(okToday()))).toBe("");
  });
  it("a full and a temporary certificate are either/or", () => {
    expect(certConflict("Yes", "60 days")).toBe(true);
    expect(certConflict("Yes", "No")).toBe(false);
    expect(certConflict("No", "30 days")).toBe(false);
  });
});

const m = vi.hoisted(() => ({
  row: [] as string[],
  saveReportFile: vi.fn(async () => "https://drive.google.com/file/d/f1/view"),
  fillReport: vi.fn(async () => new Uint8Array([1, 2, 3])),
  markInspected: vi.fn(async () => {}),
  gate: null as null | Promise<void>,
}));
vi.mock("@/lib/google", () => ({ saveReportFile: m.saveReportFile }));
vi.mock("@/lib/fillForm", () => ({ fillReport: async (...a: unknown[]) => { if (m.gate) await m.gate; return m.fillReport(...(a as [])); } }));
vi.mock("@/lib/inOrder", () => ({ inspectionBlocked: () => "" }));
vi.mock("@/lib/roster", async (orig) => ({
  ...(await orig<typeof import("@/lib/roster")>()),
  findRowByOkla: async () => 7,
  markInspected: m.markInspected,
  setReportFile: vi.fn(async () => {}),
}));
vi.mock("@/lib/sheet", async (orig) => ({ ...(await orig<typeof import("@/lib/sheet")>()), readRow: async () => m.row, requireElevatorRow: async () => 7 }));

import { COL } from "@/lib/sheet";
import { TECH } from "@/lib/tech";
import { POST } from "@/app/api/finalize/route";

function fullRow() {
  const r: string[] = [];
  for (const t of TECH) r[COL[t.key as keyof typeof COL]] = "1";
  Object.assign(r, { [COL.okla]: "990008", [COL.building]: "Sheet Building", [COL.account]: "Sheet Co", [COL.city]: "OKC", [COL.contact]: "Pat", [COL.phone]: "405", [COL.email]: "p@example.com", [COL.due]: "12/23/2026" });
  return r;
}
const report = (o = {}) => ({ date: toIso(okToday()), inspType: "Periodic", cycle: "1", test1: "", test5: "", certIssue: "Yes", tempCert: "No", condition: "No adverse conditions", notes: "", added: [], ...o });
const phone = { okla: "990008", row: 7, building: "FORGED BUILDING", account: "Other Co", carried: [] };
const send = (body: unknown) => POST(new Request("http://x/api/finalize", { method: "POST", body: JSON.stringify(body) }));

describe("/api/finalize", () => {
  beforeEach(() => { vi.clearAllMocks(); m.row = fullRow(); m.gate = null; });
  it("refuses a 2031 inspection date (used to set next due 2032)", async () => {
    expect((await send({ elevator: phone, report: report({ date: "2031-06-01" }) })).status).toBe(400);
  });
  it("refuses Certificate Yes + 60-day temporary", async () => {
    expect((await send({ elevator: phone, report: report({ tempCert: "60 days" }) })).status).toBe(400);
  });
  it("prints and names the file from the dashboard row, not the phone's copy", async () => {
    const res = await send({ elevator: phone, report: report() });
    expect(res.status).toBe(200);
    const printed = (m.fillReport.mock.calls[0] as unknown[])[1] as { elevator: { building: string } };
    expect(printed.elevator.building).toBe("Sheet Building");
    expect((m.saveReportFile.mock.calls[0] as unknown[])[0]).toContain("Sheet Building");
  });
  it("refuses when the dashboard is missing state-form details", async () => {
    m.row[COL.serial] = "";
    const res = await send({ elevator: phone, report: report() });
    expect(res.status).toBe(409);
    expect(m.saveReportFile).not.toHaveBeenCalled();
  });
  it("a double tap finishes once", async () => {
    let open!: () => void;
    m.gate = new Promise<void>((r) => (open = r));
    const a = send({ elevator: phone, report: report() });
    const b = send({ elevator: phone, report: report() });
    const second = await b;
    open();
    expect([(await a).status, second.status]).toEqual([200, 409]);
    expect(m.saveReportFile).toHaveBeenCalledTimes(1);
  });
});

describe("BUSINESS RULE: next due is set at the inspection", () => {
  beforeEach(() => { vi.clearAllMocks(); m.row = fullRow(); m.gate = null; });
  it("moves Due to inspection date + cycle even when a Due is already there", async () => {
    m.row[COL.due] = "12/23/2026";
    await send({ elevator: phone, report: report({ cycle: "2" }) });
    const t = okToday();
    const want = `${t.mo}/${t.mo === 2 && t.d === 29 ? 28 : t.d}/${t.y + 2}`;
    expect(m.markInspected).toHaveBeenCalledWith(7, expect.any(String), expect.objectContaining({ due: want }));
  });
  it("clears Due for a red tag", async () => {
    await send({ elevator: phone, report: report({ condition: "Red Tag", certIssue: "No" }) });
    expect(m.markInspected).toHaveBeenCalledWith(7, expect.any(String), expect.objectContaining({ due: "" }));
  });
});
import { nextDue } from "@/lib/reportRules";
describe("nextDue", () => {
  it("adds the cycle; Res = 1; Feb 29 → Feb 28", () => {
    expect(nextDue("11/28/2026", "1")).toBe("11/28/2027");
    expect(nextDue("11/28/2026", "Res")).toBe("11/28/2027");
    expect(nextDue("2/29/2028", "1")).toBe("2/28/2029");
    expect(nextDue("11/28/2026", "3")).toBe("11/28/2029");
  });
});
