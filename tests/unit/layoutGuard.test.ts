import { beforeEach, describe, expect, it, vi } from "vitest";
import { ELEVATOR_HEADERS } from "@/lib/layout";

// Fake Google: the header row is whatever `header` holds; every request is recorded.
const calls: { url: string; method?: string }[] = [];
let header: string[] = [];
vi.mock("google-auth-library", () => {
  class Client {
    async request(opts: { url: string; method?: string }) {
      calls.push(opts);
      if (decodeURIComponent(opts.url).includes("Elevators!A1:BY1")) return { data: { values: [header] } };
      return { data: { values: [["x"]] } };
    }
    async getClient() { return this; }
    setCredentials() {}
  }
  return { GoogleAuth: Client, OAuth2Client: Client };
});
vi.mock("@/lib/config", () => ({ readConfig: async () => new Map() }));

beforeEach(() => { calls.length = 0; vi.resetModules(); process.env.GOOGLE_SERVICE_ACCOUNT_JSON ??= JSON.stringify({ client_email: "x@y", private_key: "k" }); });

describe("Elevators reads and writes stop when columns moved", () => {
  it("passes through on the normal layout", async () => {
    header = [...ELEVATOR_HEADERS];
    const g = await import("@/lib/google");
    await expect(g.readRange("Elevators!A2:BY")).resolves.toEqual([["x"]]);
  });
  it("refuses to write anywhere in Elevators after an inserted column", async () => {
    header = [...ELEVATOR_HEADERS]; header.splice(2, 0, "Region");
    const g = await import("@/lib/google");
    await expect(g.writeCells([["Elevators!Y5", "Inspected"]])).rejects.toThrow(/columns have moved/);
    await expect(g.readRange("Elevators!A2:BY")).rejects.toThrow(/columns have moved/);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("other tabs keep working", async () => {
    header = []; header.push("nonsense");
    const g = await import("@/lib/google");
    await expect(g.readRange("Config!A1:B2")).resolves.toEqual([["x"]]);
  });
});
