import { beforeEach, describe, expect, it, vi } from "vitest";

// Locks exactly what the Payments and Unpaid bills tabs get written, so the Money
// tab and the automation's /api/payments/log keep working through any cleanup.
const google = vi.hoisted(() => ({ appendRow: vi.fn(), ensureTab: vi.fn(), readRange: vi.fn(), writeCells: vi.fn() }));
const qb = vi.hoisted(() => ({ getInvoiceBalance: vi.fn() }));
const sheet = vi.hoisted(() => ({ readRow: vi.fn(), cell: (r: Record<string, string>, c: string) => (r[c] ?? "").trim() }));
vi.mock("@/lib/google", () => google);
vi.mock("@/lib/quickbooks", () => qb);
vi.mock("@/lib/sheet", () => sheet);

import { logPayment, readPayments, readUnpaid, reconcileUnpaid } from "@/lib/payments";

const NOW = new Date("2026-11-29T03:00:00Z"); // 9pm Nov 28 in Oklahoma
const ISO = NOW.toISOString();
const elevator = (extra: Record<string, string> = {}) => ({
  okla: "990001", building: "Civic Center", account: "Lawton City", price: "$1,250.00", invoiceId: "77", tripDay: "9/11/2026", invoiceDate: "9/12/2026", ...extra,
});
let tabs: Record<string, string[][]>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  tabs = { payments: [], unpaid: [] };
  google.readRange.mockImplementation(async (range: string) => (range.startsWith("Payments") ? tabs.payments : tabs.unpaid));
});

describe("reading the tabs", () => {
  it("Payments rows, skipping ones with no OK #", async () => {
    tabs.payments = [["9/20/2026", "990001", "Civic Center", "Lawton City", "$1,250.00", "77", "9/11/2026", "x"], ["", ""], ["9/21/2026", "990002"]];
    expect(await readPayments()).toEqual([
      { paidOn: "9/20/2026", okla: "990001", building: "Civic Center", account: "Lawton City", amount: 1250, invoice: "77", tripDay: "9/11/2026" },
      { paidOn: "9/21/2026", okla: "990002", building: "", account: "", amount: 0, invoice: "", tripDay: "" },
    ]);
    expect(google.readRange).toHaveBeenCalledWith("Payments!A2:H");
  });
  it("Unpaid rows keep their sheet line", async () => {
    tabs.unpaid = [["", ""], ["9/12/2026", "990001", "Civic Center", "Lawton City", "250", "77", "9/11/2026", "x", "10/1/2026"]];
    expect(await readUnpaid()).toEqual([
      { billedOn: "9/12/2026", okla: "990001", building: "Civic Center", account: "Lawton City", amount: 250, invoice: "77", tripDay: "9/11/2026", paidOn: "10/1/2026", line: 3 },
    ]);
    expect(google.ensureTab).toHaveBeenCalledWith("Unpaid bills", ["Billed on", "OK #", "Building", "Account", "Amount", "Invoice #", "Trip day", "Carried over at", "Paid on"]);
    expect(google.readRange).toHaveBeenCalledWith("'Unpaid bills'!A2:I");
  });
});

describe("logPayment (Make calls it before the yearly reset)", () => {
  it("logs a paid elevator once", async () => {
    sheet.readRow.mockResolvedValue(elevator({ paid: "Paid", invoice: "Sent" }));
    expect(await logPayment(5)).toEqual({ logged: true });
    expect(google.appendRow).toHaveBeenCalledWith("Payments!A:H", ["11/28/2026", "990001", "Civic Center", "Lawton City", "1250", "77", "9/11/2026", ISO]);
  });
  it("skips one already logged (same invoice)", async () => {
    sheet.readRow.mockResolvedValue(elevator({ paid: "Paid", invoice: "Sent" }));
    tabs.payments = [["9/20/2026", "990001", "", "", "", "77", "1/1/2020"]];
    expect(await logPayment(5)).toEqual({ logged: false, skipped: "already logged" });
    expect(google.appendRow).not.toHaveBeenCalled();
  });
  it("without an invoice #, the same trip day counts as already logged", async () => {
    sheet.readRow.mockResolvedValue(elevator({ paid: "Paid", invoiceId: "", report: "Sent" }));
    tabs.payments = [["9/20/2026", "990001", "", "", "", "88", "9/11/2026"]];
    expect(await logPayment(5)).toEqual({ logged: false, skipped: "already logged" });
  });
  it("refuses Paid marked before this year's inspection (the reset would skip a year)", async () => {
    sheet.readRow.mockResolvedValue(elevator({ paid: "Paid", invoiceId: "", tripDay: "", due: "6/16/2027" }));
    expect(await logPayment(5)).toEqual({ logged: false, refused: expect.stringMatching(/before this year's inspection.*put 6\/16\/2027 back/) });
    expect(google.appendRow).not.toHaveBeenCalled();
    // Any sign the inspection happened this cycle is enough.
    for (const done of [{ visit: "Inspected" }, { report: "Sent" }, { invoice: "Sent" }] as Record<string, string>[]) {
      sheet.readRow.mockResolvedValue(elevator({ paid: "Paid", ...done }));
      expect((await logPayment(5)).refused).toBeUndefined();
    }
  });
  it("no elevator / not paid", async () => {
    sheet.readRow.mockResolvedValue({});
    expect(await logPayment(5)).toEqual({ logged: false, skipped: "no elevator on that row" });
    sheet.readRow.mockResolvedValue(elevator({ invoice: "Waiting" }));
    expect(await logPayment(5)).toEqual({ logged: false, skipped: "not paid" });
  });
  it("an unpaid bill that went out is carried over once", async () => {
    sheet.readRow.mockResolvedValue(elevator({ invoice: "Sent" }));
    expect(await logPayment(5)).toEqual({ logged: false, carried: true });
    expect(google.appendRow).toHaveBeenCalledWith("'Unpaid bills'!A:I", ["9/12/2026", "990001", "Civic Center", "Lawton City", "1250", "77", "9/11/2026", ISO, ""]);
    tabs.unpaid = [["9/12/2026", "990001", "", "", "", "77", ""]];
    google.appendRow.mockClear();
    expect(await logPayment(5)).toEqual({ logged: false, carried: true });
    expect(google.appendRow).not.toHaveBeenCalled();
  });
});

describe("reconcileUnpaid (hourly QuickBooks check)", () => {
  it("stamps a paid carried-over bill and logs it once", async () => {
    tabs.unpaid = [
      ["9/12/2026", "990001", "Civic Center", "Lawton City", "250", "77", "9/11/2026", "x", ""],
      ["9/12/2026", "990002", "B", "A", "100", "78", "9/11/2026", "x", ""], // still owes
      ["9/12/2026", "990003", "B", "A", "100", "", "9/11/2026", "x", ""], // no invoice #
      ["9/12/2026", "990004", "B", "A", "100", "79", "9/11/2026", "x", "10/1/2026"], // already paid
    ];
    qb.getInvoiceBalance.mockImplementation(async (id: string) => (id === "77" ? 0 : 50));
    expect(await reconcileUnpaid()).toBe(1);
    expect(qb.getInvoiceBalance).toHaveBeenCalledTimes(2);
    expect(google.writeCells).toHaveBeenCalledWith([["'Unpaid bills'!I2", "11/28/2026"]]);
    expect(google.appendRow).toHaveBeenCalledWith("Payments!A:H", ["11/28/2026", "990001", "Civic Center", "Lawton City", "250", "77", "9/11/2026", ISO]);
  });
  it("doesn't log it twice if Payments already has that invoice", async () => {
    tabs.unpaid = [["9/12/2026", "990001", "Civic Center", "Lawton City", "250", "77", "9/11/2026", "x", ""]];
    tabs.payments = [["9/20/2026", "990001", "", "", "", "77", ""]];
    qb.getInvoiceBalance.mockResolvedValue(0);
    expect(await reconcileUnpaid()).toBe(1);
    expect(google.writeCells).toHaveBeenCalled();
    expect(google.appendRow).not.toHaveBeenCalled();
  });
});
