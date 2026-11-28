import { describe, expect, it } from "vitest";
import { masterFrom, masterState } from "@/lib/switches";

const cfg = (v?: string) => new Map(v === undefined ? [] : [["masterSwitch", v]]);

describe("master switch (stress test M1: typos used to mean On)", () => {
  it.each(["On", " on ", "YES", "true", "Running"])("%j → on", (v) => expect(masterFrom(cfg(v))).toBe(true));
  it.each(["Off", "off ", "No", "Paused", "stop"])("%j → off", (v) => expect(masterState(cfg(v))).toEqual({ on: false }));
  it.each(["of", "", "maybe", "0n"])("unreadable %j → off, and flagged", (v) => expect(masterState(cfg(v))).toEqual({ on: false, unreadable: v }));
  it("no masterSwitch row at all → on, as before", () => expect(masterFrom(cfg())).toBe(true));
});
