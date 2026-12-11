import { describe, expect, it } from "vitest";
import type { Account, Elevator } from "@/lib/data";
import { TECH } from "@/lib/tech";
import { canonicalFolder, copyFields, folderNames, groupByFolder } from "@/lib/folders";

const tech = (over: Record<string, string>) => TECH.map((t) => ({ label: t.label, value: over[t.key] ?? "" }));
const unit = (okla: string, over: Partial<Elevator> = {}): Elevator => ({
  okla, building: `B${okla}`, account: "Acme", contact: "", area: "", city: "", type: "", floors: 0, cycle: "1", due: "",
  lifecycle: [], carried: tech({}), lastYear: { date: "", inspType: "", test1: "", test5: "", certIssue: "", condition: "", notes: "" },
  ...over,
});
const roster = (...units: Elevator[]): Account[] => [{ name: "Acme", units }];

describe("folders", () => {
  it("lists folder names A–Z, one spelling per name, skipping blanks", () => {
    const a = roster(unit("1", { folder: "Schools" }), unit("2", { folder: "schools" }), unit("3", { folder: "Hospitals" }), unit("4"));
    expect(folderNames(a)).toEqual(["Hospitals", "Schools"]);
    expect(folderNames(null)).toEqual([]);
  });

  it("saves a typed name with an existing folder's own spelling; 'No folder' and blank mean none", () => {
    expect(canonicalFolder("  casady  school ", ["Casady School"])).toBe("Casady School");
    expect(canonicalFolder("Brand new", ["Casady School"])).toBe("Brand new");
    expect(canonicalFolder("No folder", [])).toBe("");
    expect(canonicalFolder("   ", [])).toBe("");
  });

  it("groups by folder, A–Z, with the rest under 'No folder' last", () => {
    const g = groupByFolder([unit("1", { folder: "Zoo" }), unit("2"), unit("3", { folder: "Apts" }), unit("4", { folder: "zoo" })]);
    expect(g.map((x) => [x.name, x.units.map((u) => u.okla)])).toEqual([["Apts", ["3"]], ["Zoo", ["1", "4"]], ["No folder", ["2"]]]);
  });

  it("shows a just-made empty folder until an elevator is added", () => {
    const g = groupByFolder([unit("1")], ["Casady"]);
    expect(g.map((x) => [x.name, x.units.length])).toEqual([["Casady", 0], ["No folder", 1]]);
    const g2 = groupByFolder([unit("1", { folder: "Casady" })], ["Casady"]);
    expect(g2.map((x) => [x.name, x.units.length])).toEqual([["Casady", 1]]);
  });
});

describe("copy to new elevator", () => {
  const src = unit("990001", {
    building: "Casady School", account: "Casady", contact: "Rick Provost", email: "rick@example.com", phone: "4055551234",
    maintCo: "American Elevator", maintContact: "Sam", maintEmail: "sam@example.com", maintPhone: "4055559999",
    area: "North", city: "Oklahoma City", type: "Elevator (Traction)", floors: 3, cycle: "1", price: "$200",
    moneyPath: "Quote to PO to invoice", due: "1/2/2027", folder: "Schools", row: 7, poNumber: "PO-9", notes: "note",
    lifecycle: [{ key: "visit", label: "Visit", col: "Y", value: "Inspected", options: [] }, { key: "paid", label: "Paid", col: "AD", value: "Paid", options: [] }],
    fastTrack: { access: "2026-12-10T00:00:00Z" }, reportDone: true, lastReport: "https://drive/x",
    carried: tech({
      serial: "S-1", permit: "P-1", capacity: "3500", speed: "200", rise: "30'0\"", openings: "3", landings: "3",
      deviceType: "Traction", machineType: "Geared", installedYear: "1999", codeYear: "2016",
      hoistwayLocation: "Lobby", deviceLocation: "Single", manufacturer: "Otis",
      owner: "Casady Inc", ownerAttention: "Facilities", ownerAddress: "9500 N Pennsylvania Ave", ownerCity: "OKC", ownerState: "OK", ownerZip: "73114",
      locationAddress: "9500 N Pennsylvania Ave", locationZip: "73114", county: "Oklahoma", entityType: "Private", natureOfBusiness: "School",
    }),
  });
  const c = copyFields(src);

  it("copies the shared site info", () => {
    expect(c).toMatchObject({
      building: "Casady School", account: "Casady", area: "North", city: "Oklahoma City",
      contact: "Rick Provost", email: "rick@example.com", phone: "4055551234",
      maintCo: "American Elevator", maintContact: "Sam", maintEmail: "sam@example.com", maintPhone: "4055559999",
      type: "Elevator (Traction)", floors: "3", price: "$200", moneyPath: "Quote to PO to invoice", folder: "Schools",
      owner: "Casady Inc", ownerAttention: "Facilities", ownerAddress: "9500 N Pennsylvania Ave", ownerCity: "OKC", ownerState: "OK", ownerZip: "73114",
      locationAddress: "9500 N Pennsylvania Ave", locationZip: "73114", county: "Oklahoma", entityType: "Private", natureOfBusiness: "School",
      annual: false,
    });
  });

  it("leaves every per-unit and lifecycle field out, including the due date", () => {
    const keys = Object.keys(c);
    for (const k of [
      "okla", "serial", "permit", "capacity", "speed", "rise", "openings", "landings", "deviceType", "machineType",
      "installedYear", "codeYear", "hoistwayLocation", "deviceLocation", "manufacturer", "token",
      "due", "lifecycle", "fastTrack", "row", "poNumber", "notes", "reportDone", "lastReport", "active",
    ]) expect(keys).not.toContain(k);
  });

  it("keeps a yearly exception: a hydraulic unit set to every year stays annual", () => {
    expect(copyFields(unit("2", { type: "Elevator (Hydraulic)", cycle: "1" })).annual).toBe(true);
    expect(copyFields(unit("3", { type: "Elevator (Hydraulic)", cycle: "2" })).annual).toBe(false);
  });
});
