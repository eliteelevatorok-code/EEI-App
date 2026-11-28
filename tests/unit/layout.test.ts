import { describe, expect, it } from "vitest";
import { COL } from "@/lib/sheet";
import { ELEVATOR_HEADERS, layoutProblems } from "@/lib/layout";

const live = [...ELEVATOR_HEADERS] as string[];

describe("Elevators column-layout guard", () => {
  it("has one expected header per COL position", () => {
    expect(ELEVATOR_HEADERS.length).toBe(Math.max(...Object.values(COL)) + 1);
    expect(ELEVATOR_HEADERS[COL.email]).toBe("Email");
    expect(ELEVATOR_HEADERS[COL.paid]).toBe("Paid");
    expect(ELEVATOR_HEADERS[COL.bookingNudge]).toMatch(/Booking reminder/);
  });
  it("accepts the live layout", () => {
    expect(layoutProblems(live)).toEqual([]);
  });
  it("tolerates a renamed header (name found nowhere)", () => {
    const h = [...live]; h[COL.email] = "Customer e-mail";
    expect(layoutProblems(h)).toEqual([]);
  });
  // Stress test C1: inserting one column made City show the Area and writes land in the wrong place.
  it("catches an inserted column", () => {
    const h = [...live]; h.splice(COL.area, 0, "Region");
    const p = layoutProblems(h);
    expect(p.length).toBeGreaterThan(10);
    expect(p[0]).toContain('"Area" is in column D');
  });
  it("catches a deleted column", () => {
    const h = [...live]; h.splice(COL.phone, 1);
    expect(layoutProblems(h).some((x) => x.startsWith('"Maint. Co." is in column H'))).toBe(true);
  });
  it("catches two columns swapped by drag", () => {
    const h = [...live]; [h[COL.email], h[COL.phone]] = [h[COL.phone], h[COL.email]];
    expect(layoutProblems(h)).toHaveLength(2);
  });
});
