import { describe, expect, it } from "vitest";
import { fitToolResult } from "@/lib/assistant/fit";

const elevator = (i: number) => ({ okla: String(990000 + i), building: `Building ${i}`, price: "$350", notes: "x".repeat(800) });

describe("assistant tool results are never cut silently", () => {
  it("small answers pass through unchanged", () => {
    expect(fitToolResult([elevator(1)])).toBe(JSON.stringify([elevator(1)]));
  });
  it("a 60-elevator list is cut at a whole item and says so (used to end mid-JSON)", () => {
    const out = JSON.parse(fitToolResult(Array.from({ length: 60 }, (_, i) => elevator(i))));
    expect(out.truncated).toBe(true);
    expect(out.total).toBe(60);
    expect(out.shown).toBe(out.items.length);
    expect(out.shown).toBeLessThan(60);
    expect(out.note).toMatch(/Do NOT count or total/);
    expect(out.items.at(-1).okla).toBe(String(990000 + out.shown - 1));
  });
  it("always valid JSON within the limit", () => {
    const text = fitToolResult({ big: "y".repeat(100000) }, 5000);
    expect(text.length).toBeLessThanOrEqual(5000);
    expect(JSON.parse(text).truncated).toBe(true);
  });
});
