import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, dayNumOf, daysBetween, isRealDay, okToday, parseDate, parseIso, parseMdy, toIso, toMonthYear, todayNum } from "@/lib/dates";

afterEach(() => vi.useRealTimers());

describe("dates", () => {
  it("reads both formats, by shape only", () => {
    expect(parseMdy("9/28/2026")).toEqual({ y: 2026, mo: 9, d: 28 });
    expect(parseIso("2026-09-28")).toEqual({ y: 2026, mo: 9, d: 28 });
    expect(parseDate("2026-9-28")).toEqual({ y: 2026, mo: 9, d: 28 });
    expect(parseDate("2/30/2026")).toEqual({ y: 2026, mo: 2, d: 30 });
    expect(parseDate(" 9/28/2026")).toBeNull();
    expect(parseDate("9/28/26")).toBeNull();
  });
  it("knows real days", () => {
    expect(isRealDay({ y: 2028, mo: 2, d: 29 })).toBe(true);
    expect(isRealDay({ y: 2026, mo: 2, d: 29 })).toBe(false);
    expect(isRealDay({ y: 2026, mo: 13, d: 1 })).toBe(false);
  });
  it("formats and counts", () => {
    expect(toIso({ y: 2026, mo: 8, d: 4 })).toBe("2026-08-04");
    expect(toMonthYear({ y: 2026, mo: 9, d: 12 })).toBe("09/2026");
    expect(dayNumOf("9/28/2026")).toBe(20260928);
    expect(dayNumOf("nope")).toBe(0);
    expect(addDays({ y: 2026, mo: 12, d: 15 }, 60)).toEqual({ y: 2027, mo: 2, d: 13 });
    expect(daysBetween({ y: 2026, mo: 11, d: 28 }, { y: 2026, mo: 11, d: 20 })).toBe(-8);
  });
  it("uses Oklahoma's today, not the server's (UTC)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-29T03:00:00Z")); // 9pm Nov 28 in Oklahoma
    expect(okToday()).toEqual({ y: 2026, mo: 11, d: 28 });
    expect(todayNum()).toBe(20261128);
  });
});
