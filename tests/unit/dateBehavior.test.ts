import { afterEach, describe, expect, it, vi } from "vitest";

// Locks how the app reads and writes dates today, so a cleanup can't quietly
// change a due date, a reminder day or a report's file name.
vi.mock("@/lib/config", () => ({ readConfig: vi.fn(), writeConfig: vi.fn() }));
const google = vi.hoisted(() => ({ driveFile: vi.fn() }));
vi.mock("@/lib/google", () => google);

import { dayOf } from "@/lib/reminders";
import { toIsoDate } from "@/lib/records";
import { reportFileName } from "@/lib/reportName";
import { finishedReport } from "@/lib/report";
import { COL } from "@/lib/sheet";

afterEach(() => vi.useRealTimers());

describe("reminder days", () => {
  it.each([
    ["10/1/2026", 20261001],
    [" 2/29/2028 ", 20280229],
    ["02/09/2026", 20260209],
    ["2/29/2026", 0], // not a leap year
    ["13/1/2026", 0],
    ["0/1/2026", 0],
    ["1/0/2026", 0],
    ["1/32/2026", 0],
    ["1/1/0050", 0], // years under 100 never counted
    ["2026-10-01", 0], // only M/D/YYYY
    ["", 0],
  ])("%s → %s", (s, n) => expect(dayOf(s)).toBe(n));
});

describe("date-picker dates", () => {
  it.each([
    ["8/4/2026", "2026-08-04"],
    [" 12/31/2026 ", "2026-12-31"],
    ["2/30/2026", "2026-02-30"], // shape only — checkSafetyDate rejects it
    ["2026-08-04", "2026-08-04"],
    ["2026-8-4", ""],
    ["1/1/0050", "0050-01-01"],
    ["garbage", ""],
    [undefined, ""],
  ])("%s → %s", (s, out) => expect(toIsoDate(s)).toBe(out));
});

describe("report file names", () => {
  it.each([
    ["10/9/2026", "Lawton City: Oct 9, 2026 (TV Civic center).pdf"],
    ["01/09/2026", "Lawton City: Jan 9, 2026 (TV Civic center).pdf"],
    ["1/9/0050", "Lawton City: Jan 9, 0050 (TV Civic center).pdf"],
    ["2026-10-09", "Lawton City: 2026-10-09 (TV Civic center).pdf"],
    ["13/9/2026", "Lawton City: undefined 9, 2026 (TV Civic center).pdf"],
  ])("%s", (d, out) => expect(reportFileName("Lawton City", d, "TV Civic center", "990001")).toBe(out));
});

describe("finished report must match this visit's day", () => {
  const row = (trip: string) => {
    const r: string[] = [];
    r[COL.reportFile] = "https://drive.google.com/file/d/abc/view";
    r[COL.tripDay] = trip;
    return r;
  };
  it.each([
    ["9/11/2026", "Lawton City: Sep 11, 2026 (Civic Center).pdf", true],
    ["09/11/2026", "report-990012-9-11-2026.pdf", true],
    ["9/11/2026", "Lawton City: Sep 11, 2025 (Civic Center).pdf", false],
    ["2026-09-11", "Lawton City: Sep 11, 2026 (Civic Center).pdf", false],
  ])("trip %s, file %s → %s", async (trip, name, ok) => {
    google.driveFile.mockResolvedValue({ name, id: "abc" });
    expect(!!(await finishedReport(row(trip)))).toBe(ok);
  });
});
