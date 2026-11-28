import { beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ readConfig: vi.fn(), writeConfig: vi.fn() }));
const google = vi.hoisted(() => ({ readRange: vi.fn(), writeCells: vi.fn(), appendRow: vi.fn() }));
const webpush = vi.hoisted(() => ({ setVapidDetails: vi.fn(), sendNotification: vi.fn() }));
vi.mock("@/lib/config", () => config);
vi.mock("@/lib/google", () => google);
vi.mock("web-push", () => ({ default: webpush }));
vi.mock("@/lib/sheet", () => ({ cell: vi.fn(), readRows: vi.fn() }));
vi.mock("@/lib/switches", () => ({ isMasterOn: vi.fn(), isRowPaused: vi.fn() }));
vi.mock("@/lib/report", () => ({ finishedReport: vi.fn() }));
vi.mock("@/lib/records", () => ({ safetyAnswer: vi.fn() }));
vi.mock("@/lib/reminders", () => ({ dueReminders: vi.fn(), readReminders: vi.fn() }));
vi.mock("@/lib/payments", () => ({ readUnpaid: vi.fn() }));

import { todayNum } from "@/lib/dates";
import { readSent, saveSent, sendProblemAlert } from "@/lib/push";

const CFG = (extra: [string, string][] = []) =>
  new Map<string, string>([["vapidPublic", "pub"], ["vapidPrivate", "priv"], ["pushRunSecret", "s"], ...extra]);

beforeEach(() => {
  vi.clearAllMocks();
  config.readConfig.mockResolvedValue(CFG());
  config.writeConfig.mockResolvedValue(undefined);
  // one subscribed phone
  google.readRange.mockResolvedValue([
    ["https://push.test/1", JSON.stringify({ endpoint: "https://push.test/1", keys: { p256dh: "p", auth: "a" } }), "2026-11-01", ""],
  ]);
  webpush.sendNotification.mockResolvedValue({});
});

describe("sendProblemAlert (once a day per problem, fail-safe)", () => {
  it("records the problem BEFORE buzzing, then buzzes once", async () => {
    const order: string[] = [];
    config.writeConfig.mockImplementation(async () => void order.push("record"));
    webpush.sendNotification.mockImplementation(async () => void order.push("buzz"));
    const r = await sendProblemAlert("123", "Main St", "invoice", "QuickBooks timed out after 30s");
    expect(order).toEqual(["record", "buzz"]);
    expect(r).toMatchObject({ sent: 1, repeat: false });
    expect(webpush.sendNotification.mock.calls[0][2]).toMatchObject({ timeout: 10_000 });
  });
  it("stays quiet on a repeat the same day", async () => {
    config.readConfig.mockResolvedValue(CFG([["problemsSent", JSON.stringify({ day: todayNum(), keys: ["123:invoice"] })]]));
    const r = await sendProblemAlert("123", "Main St", "invoice", "x");
    expect(r).toEqual({ sent: 0, repeat: true });
    expect(webpush.sendNotification).not.toHaveBeenCalled();
    expect(config.writeConfig).not.toHaveBeenCalled();
  });
  it("stays quiet (and doesn't throw) when the record can't be read", async () => {
    config.readConfig.mockRejectedValue(new Error("Google Sheets timed out after 10s"));
    const r = await sendProblemAlert("123", "Main St", "invoice", "x");
    expect(r.sent).toBe(0);
    expect(r.quiet).toBeTruthy();
    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });
  it("stays quiet when the record can't be written", async () => {
    config.writeConfig.mockRejectedValue(new Error("Google Sheets timed out after 10s"));
    const r = await sendProblemAlert("123", "Main St", "invoice", "x");
    expect(r.sent).toBe(0);
    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });
  it("a different problem the same day still gets its one alert", async () => {
    config.readConfig.mockResolvedValue(CFG([["problemsSent", JSON.stringify({ day: todayNum(), keys: ["999:invoice"] })]]));
    const r = await sendProblemAlert("123", "Main St", "invoice", "x");
    expect(r.sent).toBe(1);
    expect(config.writeConfig).toHaveBeenCalledWith("problemsSent", JSON.stringify({ day: todayNum(), keys: ["999:invoice", "123:invoice"] }));
  });
});

describe("readSent / saveSent", () => {
  it("readSent says null (not 'new day') when the Config tab can't be read", async () => {
    config.readConfig.mockRejectedValue(new Error("down"));
    await expect(readSent()).resolves.toBeNull();
  });
  it("saveSent doesn't rewrite Config when nothing changed", async () => {
    await saveSent(["a", "b"], { day: todayNum(), keys: new Set(["b", "a"]) });
    expect(config.writeConfig).not.toHaveBeenCalled();
  });
  it("saveSent writes when the day or the list changed", async () => {
    await saveSent(["a"], { day: todayNum() - 1, keys: new Set(["a"]) });
    await saveSent(["a", "c"], { day: todayNum(), keys: new Set(["a"]) });
    expect(config.writeConfig).toHaveBeenCalledTimes(2);
  });
});
