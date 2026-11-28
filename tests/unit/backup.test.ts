import { beforeEach, describe, expect, it, vi } from "vitest";

const g = vi.hoisted(() => ({
  tabs: {} as Record<string, string[][]>,
  saved: [] as unknown[][],
  cfg: new Map<string, string>(),
}));
vi.mock("@/lib/google", () => ({
  listTabs: async () => Object.keys(g.tabs),
  readRangeAsTyped: async (r: string) => g.tabs[r.match(/^'(.+)'!/)![1].replace(/''/g, "'")],
  saveFileReplacing: async (...a: unknown[]) => { g.saved.push(a); return "https://drive/x"; },
}));
vi.mock("@/lib/config", () => ({ readConfig: async () => g.cfg, writeConfig: async (k: string, v: string) => { g.cfg.set(k, v); } }));
vi.mock("@/lib/dates", () => ({ isoToday: () => "2026-11-28" }));
import { dailyBackup, takeBackup } from "@/lib/backup";

beforeEach(() => {
  g.saved = [];
  g.cfg = new Map();
  g.tabs = {
    Elevators: [["OK #", "Building"], ["990001", "Tower"]],
    Config: [["masterSwitch", "On"], ["pushRunSecret", "s3cret"], ["vapidPrivate", "x"], ["vapidPublic", "pub"], ["qbRefreshToken", "t"], ["lastCheck", "2026-11-28T00:00:00Z"]],
    "Unpaid bills": [["Billed on"]],
  };
});

describe("daily dashboard backup", () => {
  it("copies every tab, but never a secret", async () => {
    const b = await takeBackup(new Date("2026-11-28T20:00:00Z"));
    expect(Object.keys(b.tabs)).toEqual(["Elevators", "Config", "Unpaid bills"]);
    expect(b.tabs.Elevators).toEqual(g.tabs.Elevators);
    expect(b.tabs.Config).toEqual([["masterSwitch", "On"], ["pushRunSecret", ""], ["vapidPrivate", ""], ["vapidPublic", "pub"], ["qbRefreshToken", ""], ["lastCheck", "2026-11-28T00:00:00Z"]]);
    expect(b.withheld).toEqual(["pushRunSecret", "vapidPrivate", "qbRefreshToken"]);
    expect(JSON.stringify(b)).not.toMatch(/s3cret/);
  });
  it("once a day: saves one dated file into _Backups, then skips", async () => {
    expect(await dailyBackup()).toEqual({ saved: true, file: "https://drive/x" });
    expect(g.saved[0][0]).toBe("EEI dashboard backup 2026-11-28.json");
    expect(g.saved[0][2]).toBe("application/json");
    expect(g.saved[0][3]).toBe("_Backups");
    expect(await dailyBackup()).toEqual({ saved: false, reason: "already backed up today" });
    expect(g.saved).toHaveLength(1);
  });
});
