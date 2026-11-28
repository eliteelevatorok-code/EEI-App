import { beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ readConfig: vi.fn(), writeConfig: vi.fn() }));
const push = vi.hoisted(() => ({ sendProblemAlert: vi.fn() }));
vi.mock("@/lib/config", () => config);
vi.mock("@/lib/push", () => push);

import { noteCheck } from "@/lib/heartbeat";

const NOW = new Date("2026-11-28T18:00:00.000Z");
const ago = (min: number) => new Map([["lastCheck", new Date(NOW.getTime() - min * 60_000).toISOString()]]);

beforeEach(() => {
  vi.clearAllMocks();
  config.writeConfig.mockResolvedValue(undefined);
  push.sendProblemAlert.mockResolvedValue({ sent: 1, repeat: false });
});

describe("missed scheduled checks", () => {
  it("master Off → nothing written, nothing sent", async () => {
    await noteCheck(ago(600), false, NOW);
    expect(config.writeConfig).not.toHaveBeenCalled();
    expect(push.sendProblemAlert).not.toHaveBeenCalled();
  });
  it("checked recently → no write (at most one write an hour)", async () => {
    await noteCheck(ago(15), true, NOW);
    expect(config.writeConfig).not.toHaveBeenCalled();
  });
  it("normal hourly stamp → written, no alert", async () => {
    const r = await noteCheck(ago(61), true, NOW);
    expect(config.writeConfig).toHaveBeenCalledWith("lastCheck", NOW.toISOString());
    expect(push.sendProblemAlert).not.toHaveBeenCalled();
    expect(r).toEqual({ recorded: true, alerted: false });
  });
  it("first time ever (no stamp) → written, no alert", async () => {
    await noteCheck(new Map(), true, NOW);
    expect(config.writeConfig).toHaveBeenCalledTimes(1);
    expect(push.sendProblemAlert).not.toHaveBeenCalled();
  });
  it("gap of hours → ONE alert, after the new stamp is saved", async () => {
    const order: string[] = [];
    config.writeConfig.mockImplementation(async () => void order.push("stamp"));
    push.sendProblemAlert.mockImplementation(async () => (order.push("alert"), { sent: 1, repeat: false }));
    const r = await noteCheck(ago(5 * 60), true, NOW);
    expect(order).toEqual(["stamp", "alert"]);
    expect(r.alerted).toBe(true);
    const [okla, , step, error] = push.sendProblemAlert.mock.calls[0];
    expect(okla).toBe("");
    expect(step).toBe("scheduled checks");
    expect(error).toMatch(/^there's been no automatic check since Nov 28, 7:00 AM/);
  });
  it("stamp can't be saved → no alert", async () => {
    config.writeConfig.mockRejectedValue(new Error("down"));
    await expect(noteCheck(ago(5 * 60), true, NOW)).rejects.toThrow();
    expect(push.sendProblemAlert).not.toHaveBeenCalled();
  });
});
