import { beforeEach, describe, expect, it, vi } from "vitest";

const cfg = vi.hoisted(() => ({ map: new Map<string, string>(), reads: 0 }));
vi.mock("@/lib/config", () => ({ readConfig: async () => { cfg.reads++; return new Map(cfg.map); }, writeConfig: async () => {} }));
vi.mock("@/lib/google", () => ({ appendRow: vi.fn(), readRange: vi.fn(), writeCells: vi.fn() }));

import { CONFIG_TTL, getPushConfig } from "@/lib/push";
import { automationSilentSince } from "@/lib/switches";

describe("Config keys are re-read, not kept for the server's whole life", () => {
  beforeEach(() => { cfg.reads = 0; });
  it("a rotated scheduler key is picked up within CONFIG_TTL", async () => {
    cfg.map = new Map([["pushRunSecret", "old"]]);
    const t = 1_000_000_000_000;
    expect((await getPushConfig(t)).runSecret).toBe("old");
    cfg.map.set("pushRunSecret", "new");
    expect((await getPushConfig(t + 1000)).runSecret).toBe("old"); // cached briefly
    expect((await getPushConfig(t + CONFIG_TTL + 1)).runSecret).toBe("new");
  });
  it("a blank key read during an edit isn't kept: the next call reads again", async () => {
    const t = 2_000_000_000_000;
    cfg.map = new Map();
    expect((await getPushConfig(t)).runSecret).toBe("");
    cfg.map.set("pushRunSecret", "back");
    expect((await getPushConfig(t + 1)).runSecret).toBe("back");
  });
});

describe("automationSilentSince (shown on Today and Settings)", () => {
  const now = Date.parse("2026-11-28T20:00:00Z");
  const c = (o: Record<string, string>) => new Map(Object.entries(o));
  it("over 3 hours without a check while running → the time it stopped", () => {
    expect(automationSilentSince(c({ masterSwitch: "On", lastCheck: "2026-11-28T16:30:00Z" }), now)).toBe("2026-11-28T16:30:00.000Z");
  });
  it("recent check, paused system, or never recorded → nothing", () => {
    expect(automationSilentSince(c({ masterSwitch: "On", lastCheck: "2026-11-28T18:00:00Z" }), now)).toBeNull();
    expect(automationSilentSince(c({ masterSwitch: "Off", lastCheck: "2026-11-01T00:00:00Z" }), now)).toBeNull();
    expect(automationSilentSince(c({ masterSwitch: "On" }), now)).toBeNull();
  });
});
