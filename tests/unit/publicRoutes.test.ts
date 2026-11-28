import { describe, expect, it, vi } from "vitest";
import { SlidingLimit, clientIp } from "@/lib/rateLimit";
import { sameSecret } from "@/lib/schedulerKey";

vi.mock("@/lib/push", () => ({ getPushConfig: vi.fn() }));
const google = vi.hoisted(() => ({ readRange: vi.fn(async () => [] as string[][]), writeCells: vi.fn() }));
vi.mock("@/lib/google", () => google);
vi.mock("@clerk/nextjs/server", () => ({ clerkClient: vi.fn(), clerkMiddleware: (f: unknown) => f, createRouteMatcher: () => () => false }));

import { findByToken, isLinkToken, newLinkToken } from "@/lib/sheet";
import { sameOrigin } from "@/proxy";

describe("link-page rate limit", () => {
  it("allows 30 a minute per address, then refuses, then recovers", () => {
    const l = new SlidingLimit(30, 60_000);
    for (let i = 0; i < 30; i++) expect(l.take("1.2.3.4", 1000 + i)).toBe(true);
    expect(l.take("1.2.3.4", 2000)).toBe(false);
    expect(l.take("5.6.7.8", 2000)).toBe(true); // someone else is unaffected
    expect(l.take("1.2.3.4", 62_000)).toBe(true);
  });
  it("never grows without end under a flood of addresses", () => {
    const l = new SlidingLimit(1, 60_000, 100);
    for (let i = 0; i < 1000; i++) l.take(`ip${i}`, 0);
    expect((l as unknown as { hits: Map<string, number[]> }).hits.size).toBeLessThanOrEqual(101);
  });
  it("reads the first forwarded address", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "9.9.9.9, 10.0.0.1" }))).toBe("9.9.9.9");
  });
});

describe("link codes", () => {
  it("a junk or huge code never costs a Google read", async () => {
    for (const t of ["", "abc", "x".repeat(5000), "' OR 1=1", "🙂".repeat(16)]) expect(await findByToken(t)).toBeNull();
    expect(google.readRange).not.toHaveBeenCalled();
  });
  it("real codes still look up", async () => {
    const t = newLinkToken();
    expect(isLinkToken(t)).toBe(true);
    await findByToken(t);
    expect(google.readRange).toHaveBeenCalledTimes(1);
  });
});

describe("scheduler key and origin checks", () => {
  it("compares the key exactly", () => {
    expect(sameSecret("abc", "abc")).toBe(true);
    expect(sameSecret("abc", "abd")).toBe(false);
    expect(sameSecret("", "abc")).toBe(false);
  });
  it("refuses another site's origin for in-app changes", () => {
    expect(sameOrigin("https://eei.example.com", "eei.example.com")).toBe(true);
    expect(sameOrigin(null, "eei.example.com")).toBe(true);
    expect(sameOrigin("https://evil.example", "eei.example.com")).toBe(false);
    expect(sameOrigin("null", "eei.example.com")).toBe(false);
  });
});
