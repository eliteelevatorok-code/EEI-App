import { afterEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("google-auth-library", () => ({
  GoogleAuth: class {
    getClient = async () => client;
  },
  OAuth2Client: class {},
}));
vi.mock("@/lib/config", () => ({ readConfig: vi.fn(), writeConfig: vi.fn() }));
vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_JSON", "{}");

import { readRange } from "@/lib/google";

afterEach(() => vi.useRealTimers());

describe("Google Sheets calls have a hard time limit", () => {
  it("asks Google's library for a 10s timeout", async () => {
    client.request.mockResolvedValue({ status: 200, data: { values: [["a"]] } });
    await expect(readRange("Config!A1:B2")).resolves.toEqual([["a"]]);
    expect(client.request.mock.calls[0][0]).toMatchObject({ timeout: 10_000 });
  });
  it("gives up on a hung call instead of waiting for minutes", async () => {
    vi.useFakeTimers();
    client.request.mockReturnValue(new Promise(() => {}));
    const p = readRange("Config!A1:B2");
    const check = expect(p).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(13_000);
    await check;
  });
});
