import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Production-readiness hardening: assistant timeout + model fallback, security
// headers, search engines kept out.

describe("assistant: model fallback and timeout", () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("ASSISTANT_FALLBACK_MODEL", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const ok = { content: [{ type: "text", text: "hi" }], stop_reason: "end_turn" };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("switches once to the newest Sonnet when the model is retired, and remembers it", async () => {
    const models: string[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/v1/models")) return json(200, { data: [{ id: "claude-opus-9" }, { id: "claude-sonnet-9" }, { id: "claude-sonnet-8" }] });
      const model = JSON.parse(String(init?.body)).model as string;
      models.push(model);
      return model === "claude-sonnet-5-5" ? json(404, { error: { type: "not_found_error", message: "model: claude-sonnet-5-5" } }) : json(200, ok);
    }) as typeof fetch;
    const c = await import("@/lib/assistant/claude");
    expect((await c.callClaude([{ role: "user", content: "hi" }])).content[0]).toEqual({ type: "text", text: "hi" });
    expect(models).toEqual(["claude-sonnet-5-5", "claude-sonnet-9"]);
    expect(c.currentModel()).toBe("claude-sonnet-9");
    await c.callClaude([{ role: "user", content: "again" }]);
    expect(models.at(-1)).toBe("claude-sonnet-9"); // no second 404 round trip
  });

  it("prefers ASSISTANT_FALLBACK_MODEL when set", async () => {
    vi.stubEnv("ASSISTANT_FALLBACK_MODEL", "claude-haiku-7");
    const models: string[] = [];
    globalThis.fetch = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      const model = JSON.parse(String(init?.body)).model as string;
      models.push(model);
      return model === "claude-haiku-7" ? json(200, ok) : json(400, { error: { message: "model: claude-sonnet-5-5 does not exist" } });
    }) as typeof fetch;
    const c = await import("@/lib/assistant/claude");
    await c.callClaude([{ role: "user", content: "hi" }]);
    expect(models).toEqual(["claude-sonnet-5-5", "claude-haiku-7"]);
  });

  it("a plain bad request is NOT treated as a retired model", async () => {
    globalThis.fetch = vi.fn(async () => json(400, { error: { message: "messages: roles must alternate" } })) as typeof fetch;
    const c = await import("@/lib/assistant/claude");
    await expect(c.callClaude([{ role: "user", content: "hi" }])).rejects.toBeInstanceOf(c.BadChatError);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(c.currentModel()).toBe("claude-sonnet-5-5");
  });

  it("gives up with plain words when Anthropic hangs past the deadline", async () => {
    globalThis.fetch = vi.fn(
      (_u: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("t"), { name: "TimeoutError" })))),
    ) as typeof fetch;
    const c = await import("@/lib/assistant/claude");
    const t0 = Date.now();
    await expect(c.callClaude([{ role: "user", content: "hi" }], undefined, Date.now() + 50)).rejects.toThrow(/took too long/);
    expect(Date.now() - t0).toBeLessThan(5_000);
  });

  it("a network failure is a friendly error, not a crash", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const c = await import("@/lib/assistant/claude");
    await expect(c.callClaude([{ role: "user", content: "hi" }])).rejects.toThrow(/Couldn't reach Anthropic/);
  });
});

describe("security headers", () => {
  it("every page refuses framing and sniffing, and keeps search engines out", async () => {
    const cfg = (await import("../../next.config")).default;
    const all = (await cfg.headers!()).find((h) => h.source === "/:path*")!.headers;
    const get = (k: string) => all.find((h) => h.key === k)?.value;
    expect(get("X-Frame-Options")).toBe("DENY");
    expect(get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(get("X-Content-Type-Options")).toBe("nosniff");
    expect(get("Referrer-Policy")).toBe("no-referrer");
    expect(get("X-Robots-Tag")).toMatch(/noindex/);
    expect(get("Permissions-Policy")).toMatch(/microphone=\(\)/);
  });
  it("robots.txt disallows everything", async () => {
    const robots = (await import("@/app/robots")).default();
    expect(robots.rules).toEqual([{ userAgent: "*", disallow: "/" }]);
  });
});

describe("scheduler key rotation", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.doUnmock("@/lib/push"));
  const withKeys = async (runSecret: string, runSecretNext: string) => {
    vi.doMock("@/lib/push", () => ({ getPushConfig: async () => ({ runSecret, runSecretNext }) }));
    const { rejectUnlessScheduler } = await import("@/lib/schedulerKey");
    return (key: string) => rejectUnlessScheduler(new Request("http://x/api/push/run", { headers: key ? { "x-scheduler-key": key } : {} }));
  };
  it("without a rotation, only the current key works", async () => {
    const check = await withKeys("current-key", "");
    expect(await check("current-key")).toBeNull();
    expect((await check("other"))?.status).toBe(403);
    expect((await check(""))?.status).toBe(403);
  });
  it("during a rotation both the current and the next key work, nothing else", async () => {
    const check = await withKeys("current-key", "next-key");
    expect(await check("current-key")).toBeNull();
    expect(await check("next-key")).toBeNull();
    expect((await check("other"))?.status).toBe(403);
    expect((await check(""))?.status).toBe(403);
  });
  it("a next key alone (current blank) never opens the door", async () => {
    const check = await withKeys("", "next-key");
    expect((await check("next-key"))?.status).toBe(403);
  });
});
