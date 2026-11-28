import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseMoney } from "@/lib/money";

describe("parseMoney (strict)", () => {
  it.each([
    ["350", 350], ["350.5", 350.5], ["350.00", 350], ["$350", 350], ["$1,250", 1250],
    ["$1,250.00", 1250], [" 1,250 USD ", 1250], ["1250", 1250], ["0", 0],
  ])("reads %s", (raw, n) => expect(parseMoney(raw)).toBe(n));
  // Stress test B2: the old reader glued every digit together.
  it.each(["350 x2", "$350 (2 cars)", "$1.250,00", "350/yr", "-350", "about 300", "1,25", "", "12,3456", "$"])(
    "refuses %j instead of guessing",
    (raw) => expect(parseMoney(raw)).toBeNull(),
  );
});

const m = vi.hoisted(() => ({
  row: [] as string[],
  createInvoice: vi.fn(async () => ({ Id: "77" })),
  sendProblemAlert: vi.fn(async () => ({ sent: 1, repeat: false })),
  writeRow: vi.fn(async () => {}),
}));
vi.mock("@/lib/sheet", async (orig) => ({ ...(await orig<typeof import("@/lib/sheet")>()), readRow: async () => m.row, writeRow: m.writeRow }));
vi.mock("@/lib/quickbooks", () => ({ createInvoice: m.createInvoice, getInvoiceBalance: vi.fn(), isSandbox: async () => true, sendInvoice: vi.fn() }));
vi.mock("@/lib/switches", () => ({ isMasterOn: async () => true, isRowPaused: () => false }));
vi.mock("@/lib/push", () => ({ sendProblemAlert: m.sendProblemAlert }));

import { COL } from "@/lib/sheet";
import { invoiceRow } from "@/lib/invoice";

function rowWith(price: string) {
  const r: string[] = [];
  r[COL.okla] = "990002"; r[COL.building] = "Tower"; r[COL.account] = "Acme"; r[COL.email] = "a@example.com";
  r[COL.report] = "Sent"; r[COL.price] = price;
  return r;
}

describe("invoiceRow never bills a guessed amount", () => {
  beforeEach(() => vi.clearAllMocks());
  it("holds the bill and alerts once for '350 x2' (used to bill $3,502)", async () => {
    m.row = rowWith("350 x2");
    await expect(invoiceRow(5)).resolves.toEqual({ invoiced: false, skipped: "price isn't a plain amount" });
    expect(m.createInvoice).not.toHaveBeenCalled();
    expect(m.sendProblemAlert).toHaveBeenCalledTimes(1);
  });
  it("bills $1,250.00 as 1250", async () => {
    m.row = rowWith("$1,250.00");
    const r = await invoiceRow(5);
    expect(r).toMatchObject({ invoiced: true, amount: 1250 });
    expect(m.createInvoice).toHaveBeenCalledWith(expect.objectContaining({ amount: 1250 }));
  });
});
