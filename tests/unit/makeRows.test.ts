import { beforeEach, describe, expect, it, vi } from "vitest";

// The sheet: row 5 = 990001, row 6 = 990002 (someone inserted a row above after Make read the sheet).
const m = vi.hoisted(() => ({
  invoiceRow: vi.fn(async (row: number) => ({ invoiced: true, row })),
  logPayment: vi.fn(async (row: number) => ({ logged: true, row })),
}));
vi.mock("@/lib/google", () => ({
  readRange: async (range: string) => {
    const rows: Record<number, string[]> = { 5: ["990001"], 6: ["990002"] };
    const one = range.match(/A(\d+):[A-Z]+(\d+)$/);
    if (one) return rows[+one[1]] ? [rows[+one[1]]] : [];
    return [[], [], [], ["990001"], ["990002"]]; // A2:… (rows 2..6)
  },
  writeCells: vi.fn(),
}));
vi.mock("@/lib/schedulerKey", () => ({ rejectUnlessScheduler: async () => null }));
vi.mock("@/lib/push", () => ({ sendProblemAlert: vi.fn() }));
vi.mock("@/lib/invoice", () => ({ invoiceRow: m.invoiceRow, reconcileRow: vi.fn() }));
vi.mock("@/lib/payments", () => ({ logPayment: m.logPayment }));

import { GET as invoiceRun } from "@/app/api/invoice/run/route";
import { GET as paymentsLog } from "@/app/api/payments/log/route";

const get = (h: (r: Request) => Promise<Response>, q: string) => h(new Request(`http://x/api?${q}`)).then((r) => r.json());

describe("Make's row-numbered calls (stress test B3)", () => {
  beforeEach(() => vi.clearAllMocks());
  it("bills the elevator Make meant even after rows shifted", async () => {
    await get(invoiceRun, "row=5&okla=990002");
    expect(m.invoiceRow).toHaveBeenCalledWith(6);
  });
  it("skips (no bill) when that elevator is gone", async () => {
    const out = await get(invoiceRun, "row=5&okla=990999");
    expect(out.skipped).toMatch(/isn't on the dashboard/);
    expect(m.invoiceRow).not.toHaveBeenCalled();
  });
  it("logs the payment for the right elevator", async () => {
    await get(paymentsLog, "row=5&okla=990002");
    expect(m.logPayment).toHaveBeenCalledWith(6);
  });
  it("without okla, behaves as before", async () => {
    await get(invoiceRun, "row=5");
    expect(m.invoiceRow).toHaveBeenCalledWith(5);
  });
});
