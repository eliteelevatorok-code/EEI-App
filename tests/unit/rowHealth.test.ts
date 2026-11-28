import { describe, expect, it } from "vitest";
import { COL } from "@/lib/sheet";
import { duplicateOklas, rowIssues } from "@/lib/rowHealth";

const row = (o: Partial<Record<keyof typeof COL, string>> = {}) => {
  const r: string[] = [];
  Object.assign(r, { [COL.okla]: "990001", [COL.building]: "Tower", [COL.email]: "pat@example.com", [COL.cycle]: "1", [COL.price]: "$350", [COL.due]: "6/16/2027" });
  for (const [k, v] of Object.entries(o)) r[COL[k as keyof typeof COL]] = v as string;
  return r;
};
const keys = (o: Partial<Record<keyof typeof COL, string>>) => rowIssues(row(o)).map((i) => i.key.split(":")[0]);

describe("sheet health: hand edits that used to fail silently", () => {
  it("a clean row has no issues", () => expect(rowIssues(row())).toEqual([]));
  it("unreadable due, cycle, email, maintenance email, price", () => {
    expect(keys({ due: "13/45/2026" })).toEqual(["baddue"]);
    expect(keys({ cycle: "banana" })).toEqual(["badcycle"]);
    expect(keys({ email: "pat at example" })).toEqual(["bademail"]);
    expect(keys({ maintEmail: "x@" })).toEqual(["badmaintEmail"]);
    expect(keys({ price: "350 x2" })).toEqual(["badprice"]);
  });
  it("an Active value that reads as ON though the typist meant a pause", () => {
    expect(keys({ active: "off - modernizing" })).toEqual(["badactive"]);
    expect(keys({ active: "paused" })).toEqual(["badactive"]);
    for (const ok of ["", "On", "Off", " off ", "YES"]) expect(keys({ active: ok })).toEqual([]);
  });
  it("a booked trip day the report email can't read", () => {
    expect(keys({ visit: "Booked", tripDay: "next tues" })).toEqual(["badtripDay"]);
    expect(keys({ visit: "", tripDay: "next tues" })).toEqual([]);
  });
  it("Paid before this year's inspection", () => {
    expect(keys({ paid: "Paid" })).toEqual(["paidearly"]);
    expect(keys({ paid: "Paid", invoice: "Sent" })).toEqual([]);
  });
  it("the key carries the bad value, so a new mistake is announced again", () => {
    expect(rowIssues(row({ due: "13/45/2026" }))[0].key).toBe("baddue:990001:13/45/2026");
  });
  it("duplicate OK #s, leading zero or not", () => {
    expect([...duplicateOklas([row(), row({ okla: "0990001" }), row({ okla: "990002" })])].sort()).toEqual(["0990001", "990001"]);
  });
});
