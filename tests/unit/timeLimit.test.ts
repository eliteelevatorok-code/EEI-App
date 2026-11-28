import { afterEach, describe, expect, it, vi } from "vitest";
import { TimeLimitError, timedFetch, withTimeLimit } from "@/lib/timeLimit";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("withTimeLimit", () => {
  it("passes a quick answer through", async () => {
    await expect(withTimeLimit(Promise.resolve(5), 1000, "x")).resolves.toBe(5);
  });
  it("gives up on a call that never answers, with plain words", async () => {
    vi.useFakeTimers();
    const p = withTimeLimit(new Promise(() => {}), 10_000, "Google Sheets");
    const check = expect(p).rejects.toThrow("Google Sheets timed out after 10s");
    await vi.advanceTimersByTimeAsync(10_000);
    await check;
  });
  it("keeps the original error when the call fails on its own", async () => {
    await expect(withTimeLimit(Promise.reject(new Error("boom")), 1000, "x")).rejects.toThrow("boom");
  });
});

describe("timedFetch", () => {
  it("cancels a hanging request at the limit", async () => {
    vi.useFakeTimers();
    let aborted = false;
    vi.stubGlobal("fetch", (_u: string, init: RequestInit) =>
      new Promise((_, reject) => {
        init.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("aborted"));
        });
      }));
    const p = timedFetch("https://example.test", {}, 15_000, "Calendly");
    const check = expect(p).rejects.toBeInstanceOf(TimeLimitError);
    await vi.advanceTimersByTimeAsync(15_000);
    await check;
    expect(aborted).toBe(true);
  });
  it("returns a readable answer when the service replies in time", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    const res = await timedFetch("https://example.test", {}, 1000, "QuickBooks");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: 1 });
  });
});
