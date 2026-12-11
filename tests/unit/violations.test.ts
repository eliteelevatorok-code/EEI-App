import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { STEPS, VHEAD, VIOLATIONS, parseViolation } from "@/lib/violations";
import { FORM_LINES, formLines } from "@/lib/formLines";
import { fillReport, type FinalizePayload } from "@/lib/fillForm";

describe("Robert's violation list", () => {
  it("has 55 / 20 / 25 / 17 / 12 items in STEP I–V (129 total)", () => {
    expect(STEPS.map((s) => s.step)).toEqual(["STEP I", "STEP II", "STEP III", "STEP IV", "STEP V"]);
    expect(STEPS.map((s) => s.items.length)).toEqual([55, 20, 25, 17, 12]);
    expect(VIOLATIONS).toHaveLength(129);
    expect(VIOLATIONS).toEqual(STEPS.flatMap((s) => s.items));
  });

  it("keeps the original 44 STEP I items first and the STEP I heading", () => {
    expect(VIOLATIONS[0]).toBe("Access keys shall be provided -- 17.1-8.6.11.3,-MR");
    expect(VIOLATIONS[43]).toBe("Replace a worn belt, and/or chain (entire set must be replaced) -- 17.1-8.6.3.5,-MR");
    expect(VIOLATIONS[44]).toBe("Provide means to control the ambient temperature in the machine room -- 17.1-2.7.6.3.2,-MR");
    expect(VHEAD).toBe(
      "STEP I — Machine room inspection. This is where test, maintenance, monthly firefighter documents are located also elevator drive unit serial number and ID number.",
    );
    expect(STEPS.every((s) => s.description.trim().length > 0)).toBe(true);
  });

  it("has the state form's extra firefighter item in STEP V, right after the two FF items", () => {
    const v = STEPS[4].items;
    expect(v[1]).toBe("Fire alarm initiating devices shall recall elevator to proper landing when activated -- 17.1-2.27.3.2,-FF");
    const extra = "Requires firefighter service to be installed to all elevators that travel more then twenty-five(25) feet -- 17.3-3.11.3";
    expect(v[2]).toBe(extra);
    expect(parseViolation(extra)).toEqual({
      text: "Requires firefighter service to be installed to all elevators that travel more then twenty-five(25) feet",
      code: "17.3-3.11.3",
    });
  });

  it("has no duplicates", () => {
    expect(new Set(VIOLATIONS).size).toBe(VIOLATIONS.length);
  });

  it("every item parses to a non-empty label, and the odd lines show whole", () => {
    for (const raw of VIOLATIONS) {
      const p = parseViolation(raw);
      expect(p.text.trim().length).toBeGreaterThan(0);
      expect(typeof p.code).toBe("string");
    }
    const odd = VIOLATIONS.filter((v) => !v.includes(" -- "));
    expect(odd).toHaveLength(4);
    for (const raw of odd) expect(parseViolation(raw)).toEqual({ text: raw, code: "" });
  });
});

describe("state form with violations from every step", () => {
  const mk = (raw: string) => ({ raw, kind: "V" as const, violation: parseViolation(raw).text, comment: "" });

  it("counts one line per violation, whichever step it came from", () => {
    const oneEach = STEPS.map((s) => mk(s.items[s.items.length - 1]));
    expect(formLines({ added: oneEach }).lines).toHaveLength(5);
    // A long item carries on to the next line, so all 129 take more than 129 lines.
    const all = VIOLATIONS.map(mk);
    expect(formLines({ added: all }).lines.length).toBeGreaterThanOrEqual(129);
    for (const raw of VIOLATIONS) expect(formLines({ added: [mk(raw)] }).lines.length).toBeGreaterThanOrEqual(1);
    expect(formLines({ added: all }).lines.length > FORM_LINES).toBe(true);
  });

  it("prints every item from every step on the form", async () => {
    const tpl = readFileSync("templates/inspection-form.pdf");
    const picked = [...STEPS.map((s) => s.items[s.items.length - 1]), ...VIOLATIONS.filter((v) => !v.includes(" -- "))];
    const payload = {
      elevator: { okla: "990001", building: "Test", account: "Test Co", city: "", contact: "", phone: "", email: "", carried: [] },
      report: {
        date: "2026-12-10", inspType: "Periodic", cycle: "1", test1: "", test5: "", certIssue: "Yes", tempCert: "No",
        condition: "", notes: "", added: picked.map(mk), recommendations: [], comments: [],
      },
    } as unknown as FinalizePayload;
    const out = await fillReport(tpl, payload);
    const doc = await PDFDocument.load(out);
    // The lines are stamped onto the page, so read them back from the page content.
    const { execFileSync } = await import("node:child_process");
    const { writeFileSync } = await import("node:fs");
    writeFileSync("/tmp/eei-violations-test.pdf", out);
    const text = execFileSync("pdftotext", ["-layout", "-f", "1", "-l", "2", "/tmp/eei-violations-test.pdf", "-"]).toString().replace(/\s+/g, " ");
    expect(doc.getPageCount()).toBe(8);
    // Page 1 holds 7 lines; the rest carry on to the continuation page, without
    // their V numbers.
    picked.forEach((raw, i) => {
      if (i < 7) expect(text).toContain(`V${i + 1} `);
      expect(text).toContain(raw.split(/\s+/).slice(0, 4).join(" "));
    });
    expect(text).toMatch(/# Violations[\s\S]*?9/);
  }, 60000);
});
