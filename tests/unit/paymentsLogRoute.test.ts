import { describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ alerts: [] as unknown[][] }));
vi.mock("@/lib/schedulerKey", () => ({ rejectUnlessScheduler: async () => null }));
vi.mock("@/lib/push", () => ({ sendProblemAlert: async (...a: unknown[]) => { m.alerts.push(a); return { sent: 1 }; } }));
vi.mock("@/lib/payments", () => ({ logPayment: async (row: number) => (row === 7 ? { logged: false, refused: "too early" } : { logged: true }) }));
vi.mock("@/lib/sheet", async (orig) => ({ ...(await orig<typeof import("@/lib/sheet")>()), readRow: async () => { const r: string[] = []; r[0] = "990018"; r[1] = "Tower"; return r; } }));
import { GET } from "@/app/api/payments/log/route";

describe("/api/payments/log", () => {
  it("answers 409 for Paid-before-inspection and alerts", async () => {
    const r = await GET(new Request("http://x/api/payments/log?row=7"));
    expect(r.status).toBe(409);
    expect(m.alerts[0]).toEqual(["990018", "Tower", "yearly restart", "too early"]);
  });
  it("still answers 200 for a normal payment", async () => {
    expect((await GET(new Request("http://x/api/payments/log?row=8"))).status).toBe(200);
  });
});
