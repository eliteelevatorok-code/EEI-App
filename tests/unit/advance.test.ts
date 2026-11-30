import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  row: [] as string[],
  master: true,
  writeRow: vi.fn(async (_row: number, values: Record<string, string>) => {
    const { COL } = await import("@/lib/sheet");
    for (const [k, v] of Object.entries(values)) m.row[COL[k as keyof typeof COL]] = v;
  }),
  invoiceRow: vi.fn(async (): Promise<{ invoiced: boolean; skipped?: string; row?: number; building?: string; invoiceId?: string; amount?: number; sent?: boolean }> => ({ invoiced: false, skipped: "not yet" })),
  reconcileRow: vi.fn(async (): Promise<{ paid: boolean; skipped?: string }> => ({ paid: false, skipped: "balance" })),
  logPayment: vi.fn(async (): Promise<{ logged: boolean; refused?: string }> => ({ logged: true })),
  alert: vi.fn(async () => {}),
}));

vi.mock("@/lib/google", () => ({ writeCell: vi.fn(), writeCells: vi.fn() }));
vi.mock("@/lib/sheet", async (orig) => {
  const real = await orig<typeof import("@/lib/sheet")>();
  return { ...real, readRow: async () => m.row, writeRow: m.writeRow };
});
vi.mock("@/lib/switches", () => ({ isMasterOn: async () => m.master, isRowPaused: (r: string[]) => (r[37] ?? "").toLowerCase() === "off" }));
vi.mock("@/lib/invoice", () => ({ invoiceRow: m.invoiceRow, reconcileRow: m.reconcileRow }));
vi.mock("@/lib/payments", async (orig) => {
  const real = await orig<typeof import("@/lib/payments")>();
  return { ...real, logPayment: m.logPayment };
});
vi.mock("@/lib/push", () => ({ sendProblemAlert: m.alert }));

import { COL } from "@/lib/sheet";
import { advanceElevator } from "@/lib/advance";

function seed(values: Record<string, string>) {
  m.row = [];
  m.row[COL.okla] = "990001";
  m.row[COL.building] = "TV Civic Center";
  m.row[COL.cycle] = "1";
  m.row[COL.token] = "a".repeat(32);
  for (const [k, v] of Object.entries(values)) m.row[COL[k as keyof typeof COL]] = v;
}

describe("advanceElevator", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.master = true;
    m.invoiceRow.mockResolvedValue({ invoiced: false, skipped: "not yet" });
    m.reconcileRow.mockResolvedValue({ paid: false, skipped: "balance" });
    m.logPayment.mockResolvedValue({ logged: true });
    seed({});
  });

  it("logs the payment and resets the cycle when Paid is marked after an inspection", async () => {
    seed({ paid: "Paid", visit: "Inspected", tripDay: "10/28/2026", due: "10/14/2027", invoice: "Sent" });
    const { did } = await advanceElevator(2, new Date("2026-11-30T12:00:00-06:00"));
    expect(did).toEqual(["reset"]);
    expect(m.logPayment).toHaveBeenCalledWith(2);
    expect(m.row[COL.paid]).toBe("");
    expect(m.row[COL.visit]).toBe("");
    expect(m.row[COL.tripDay]).toBe("");
    expect(m.row[COL.newTimer]).toBe("");
    expect(m.row[COL.due]).toBe("10/28/2027");
  });

  it("clears a stray Next year set up = Set and still resets", async () => {
    seed({ paid: "Paid", visit: "Inspected", tripDay: "10/28/2026", due: "10/14/2027", newTimer: "Set" });
    const { did } = await advanceElevator(2, new Date("2026-11-30T12:00:00-06:00"));
    expect(did).toEqual(["cleared-next-year-flag", "reset"]);
    expect(m.row[COL.newTimer]).toBe("");
    expect(m.row[COL.paid]).toBe("");
    expect(m.row[COL.due]).toBe("10/28/2027");
  });

  it("does not reset Paid that was marked before the inspection", async () => {
    seed({ paid: "Paid", due: "10/14/2027" });
    m.logPayment.mockResolvedValue({ logged: false, refused: "too early" });
    const { did } = await advanceElevator(2);
    expect(did).toEqual([]);
    expect(m.logPayment).not.toHaveBeenCalled();
    expect(m.writeRow).not.toHaveBeenCalled();
  });

  it("does not reset while the master switch is off (but still clears a stray Set)", async () => {
    m.master = false;
    seed({ paid: "Paid", visit: "Inspected", newTimer: "Set", due: "10/14/2027" });
    const { did } = await advanceElevator(2);
    expect(did).toEqual(["cleared-next-year-flag"]);
    expect(m.logPayment).not.toHaveBeenCalled();
    expect(m.row[COL.newTimer]).toBe("");
    expect(m.row[COL.paid]).toBe("Paid");
  });

  it("does not reset a paused elevator", async () => {
    seed({ paid: "Paid", visit: "Inspected", tripDay: "10/28/2026", due: "10/14/2027", active: "Off" });
    const { did } = await advanceElevator(2);
    expect(did).toEqual([]);
    expect(m.logPayment).not.toHaveBeenCalled();
  });

  it("creates a QuickBooks invoice when the report is filed and the invoice is not out", async () => {
    seed({ report: "Sent", invoice: "" });
    m.invoiceRow.mockImplementation(async () => {
      m.row[COL.invoice] = "Sent";
      return { invoiced: true, row: 2, building: "TV Civic Center", invoiceId: "797", amount: 5, sent: false };
    });
    const { did } = await advanceElevator(2);
    expect(did).toEqual(["invoice"]);
    expect(m.invoiceRow).toHaveBeenCalledWith(2);
  });

  it("marks Paid when QuickBooks shows a zero balance", async () => {
    seed({ report: "Sent", invoice: "Sent", visit: "Inspected", tripDay: "10/28/2026", due: "10/14/2027" });
    m.reconcileRow.mockImplementation(async () => {
      m.row[COL.paid] = "Paid";
      return { paid: true };
    });
    const { did } = await advanceElevator(2, new Date("2026-11-30T12:00:00-06:00"));
    expect(did).toEqual(["paid-check", "reset"]);
    expect(m.row[COL.paid]).toBe("");
    expect(m.row[COL.due]).toBe("10/28/2027");
  });

  it("resets an unpaid billed elevator when the next due date is under 60 days away", async () => {
    seed({ invoice: "Sent", paid: "", tripDay: "10/28/2025", due: "10/28/2026", visit: "Inspected" });
    const { did } = await advanceElevator(2, new Date("2026-11-30T12:00:00-06:00"));
    expect(did).toEqual(["reset"]);
    expect(m.logPayment).toHaveBeenCalledWith(2);
    expect(m.row[COL.due]).toBe("10/28/2026");
  });

  it("leaves a blank due date blank after a reset", async () => {
    seed({ paid: "Paid", visit: "Inspected", tripDay: "10/28/2026", due: "" });
    const { did } = await advanceElevator(2);
    expect(did).toEqual(["reset"]);
    expect(m.row[COL.due] ?? "").toBe("");
  });
});
