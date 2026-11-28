import { beforeEach, describe, expect, it, vi } from "vitest";

const google = vi.hoisted(() => ({ readRange: vi.fn(), writeCells: vi.fn(), appendRow: vi.fn() }));
vi.mock("@/lib/google", () => google);
vi.mock("@/lib/secretBox", () => ({ isSealed: () => false, seal: (v: string) => `sealed:${v}`, unseal: (v: string) => v }));

import { writeConfig } from "@/lib/config";

beforeEach(() => {
  vi.clearAllMocks();
  google.readRange.mockResolvedValue([["masterSwitch", "Off"], ["alertsSent", '{"day":20261128,"keys":[]}']]);
});

describe("writeConfig", () => {
  it("doesn't touch the sheet when the value is already there", async () => {
    await writeConfig("alertsSent", '{"day":20261128,"keys":[]}');
    expect(google.writeCells).not.toHaveBeenCalled();
    expect(google.appendRow).not.toHaveBeenCalled();
  });
  it("writes a changed value into its own row", async () => {
    await writeConfig("masterSwitch", "On");
    expect(google.writeCells).toHaveBeenCalledWith([["Config!B1", "On"]]);
  });
  it("adds a new setting at the end", async () => {
    await writeConfig("lastCheck", "2026-11-28T17:00:00.000Z");
    expect(google.appendRow).toHaveBeenCalledWith("Config!A:B", ["lastCheck", "2026-11-28T17:00:00.000Z"]);
  });
});
