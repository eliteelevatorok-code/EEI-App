import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.hoisted(() => ({
  alertItems: vi.fn(),
  readSent: vi.fn(),
  saveSent: vi.fn(),
  sendAlert: vi.fn(),
  sendProblemAlert: vi.fn(async () => ({ sent: 1 })),
}));
const backup = vi.hoisted(() => ({ dailyBackup: vi.fn(async () => ({ saved: true, file: "f" })) }));
vi.mock("@/lib/backup", () => backup);
vi.mock("@/lib/push", () => push);
vi.mock("@/lib/dates", () => ({ todayNum: () => 20261128 }));
vi.mock("@/lib/schedulerKey", () => ({ rejectUnlessScheduler: async () => null }));
vi.mock("@/lib/reminders", () => ({ dropReminders: vi.fn() }));
vi.mock("@/lib/booking", () => ({ syncBookings: vi.fn() }));
vi.mock("@/lib/switches", () => ({ isMasterOn: async () => false }));
vi.mock("@/lib/payments", () => ({ reconcileUnpaid: vi.fn() }));

import { POST } from "@/app/api/push/run/route";

const item = { key: "due:1", okla: "1", building: "Main St", title: "Inspection today: Main St" };
const run = async () => (await POST(new Request("https://app.test/api/push/run", { method: "POST" }))).json();

beforeEach(() => {
  vi.clearAllMocks();
  push.alertItems.mockResolvedValue([item]);
  push.saveSent.mockResolvedValue(undefined);
  push.sendAlert.mockResolvedValue({ sent: 1, pruned: 0 });
});

describe("/api/push/run", () => {
  it("can't read what was sent → sends nothing", async () => {
    push.readSent.mockResolvedValue(null);
    const body = await run();
    expect(push.sendAlert).not.toHaveBeenCalled();
    expect(push.saveSent).not.toHaveBeenCalled();
    expect(body).toMatchObject({ ok: true, sent: 0, alert: null });
  });
  it("records what's being sent BEFORE sending it", async () => {
    push.readSent.mockResolvedValue({ day: 20261127, keys: new Set() });
    const order: string[] = [];
    push.saveSent.mockImplementation(async () => void order.push("save"));
    push.sendAlert.mockImplementation(async () => (order.push("send"), { sent: 1, pruned: 0 }));
    const body = await run();
    expect(order).toEqual(["save", "send"]);
    expect(body).toMatchObject({ ok: true, morning: true, sent: 1 });
  });
  it("can't record → sends nothing (so the next hour can't repeat it)", async () => {
    push.readSent.mockResolvedValue({ day: 20261127, keys: new Set() });
    push.saveSent.mockRejectedValue(new Error("Google Sheets timed out after 10s"));
    const body = await run();
    expect(push.sendAlert).not.toHaveBeenCalled();
    expect(body).toMatchObject({ ok: true, sent: 0 });
  });
  it("already announced today → no alert", async () => {
    push.readSent.mockResolvedValue({ day: 20261128, keys: new Set(["due:1"]) });
    await run();
    expect(push.sendAlert).not.toHaveBeenCalled();
  });
  it("runs the daily backup, and a failed backup alerts without stopping the alerts", async () => {
    push.readSent.mockResolvedValue({ day: 20261128, keys: new Set() });
    expect((await run()).backup).toEqual({ saved: true, file: "f" });
    backup.dailyBackup.mockRejectedValueOnce(new Error("Drive down"));
    const r = await run();
    expect(r.backup).toEqual({ error: "Drive down" });
    expect(push.sendProblemAlert).toHaveBeenCalledWith("", "(the dashboard)", "daily backup", "Drive down");
    expect(push.sendAlert).toHaveBeenCalled();
  });
});
