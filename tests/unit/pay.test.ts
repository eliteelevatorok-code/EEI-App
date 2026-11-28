import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ row: [] as string[], writes: [] as unknown[], sandbox: true }));
vi.mock("@/lib/sheet", async (orig) => ({
  ...(await orig<typeof import("@/lib/sheet")>()),
  findByToken: async (t: string) => (t === "good" ? { row: 9, cells: m.row } : null),
  writeRow: async (row: number, v: unknown) => { m.writes.push([row, v]); },
}));
vi.mock("@/lib/quickbooks", () => ({ isSandbox: async () => m.sandbox, getInvoicePayLink: async () => "https://qb.example/pay" }));

import { COL } from "@/lib/sheet";
import { GET, POST } from "@/app/api/pay/route";

const row = (o: Partial<Record<keyof typeof COL, string>>) => {
  const r: string[] = [];
  r[COL.okla] = "990001"; r[COL.building] = "Tower"; r[COL.price] = "$350";
  for (const [k, v] of Object.entries(o)) r[COL[k as keyof typeof COL]] = v as string;
  return r;
};
const get = async () => (await GET(new Request("http://x/api/pay?t=good"))).json();
const press = () => POST(new Request("http://x/api/pay", { method: "POST", body: JSON.stringify({ token: "good" }) }));

describe("pay link only works while this cycle's bill is out", () => {
  beforeEach(() => { m.writes = []; m.sandbox = true; });
  it("old link after the yearly reset: nothing due, no price, button refused (Paid would skip a year)", async () => {
    m.row = row({ invoice: "", paid: "" });
    expect(await get()).toEqual({ building: "Tower", nothingDue: true });
    const r = await press();
    expect(r.status).toBe(409);
    expect(m.writes).toEqual([]);
  });
  it("before this year's invoice: refused too", async () => {
    m.row = row({ report: "Sent", invoice: "" });
    expect((await press()).status).toBe(409);
    expect(m.writes).toEqual([]);
  });
  it("invoice out and unpaid: shows the amount and the test button marks it paid", async () => {
    m.row = row({ invoice: "Sent", paid: "" });
    expect(await get()).toMatchObject({ price: "$350", alreadyPaid: false, real: false });
    expect((await press()).status).toBe(200);
    expect(m.writes).toEqual([[9, { paid: "Paid" }]]);
  });
  it("a second press after paying is a no-op", async () => {
    m.row = row({ invoice: "Sent", paid: "Paid" });
    expect((await press()).status).toBe(200);
    expect(m.writes).toEqual([]);
  });
  it("real company: the button is always refused", async () => {
    m.sandbox = false;
    m.row = row({ invoice: "Sent" });
    expect((await press()).status).toBe(403);
  });
});
