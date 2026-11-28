import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rows: [] as string[][],
  used: [] as string[][],
  active: [] as unknown[],
  canceled: [] as unknown[],
  people: {} as Record<string, unknown[]>,
  appended: [] as unknown[],
  writes: [] as unknown[],
  alerts: [] as string[][],
}));
vi.mock("@/lib/calendly", () => ({
  OK_TZ: "America/Chicago",
  calendlyConfigured: () => true,
  me: async () => ({ uri: "u" }),
  listEvents: async (_u: unknown, status: string) => (status === "active" ? m.active : m.canceled),
  invitees: async (ev: { uri: string }) => m.people[ev.uri] ?? [],
}));
vi.mock("@/lib/google", () => ({
  readRange: async () => m.used,
  appendRow: async (_r: string, v: unknown) => { m.appended.push(v); return 1; },
  writeCells: async (c: unknown[]) => { m.writes.push(...c); },
}));
vi.mock("@/lib/push", () => ({ sendAlert: async (t: string, b: string) => { m.alerts.push([t, b]); return { sent: 1, pruned: 0 }; } }));
vi.mock("@/lib/sheet", async (orig) => ({ ...(await orig<typeof import("@/lib/sheet")>()), readRows: async () => m.rows }));

import { COL } from "@/lib/sheet";
import { syncBookings } from "@/lib/booking";

const SENT = "2026-11-20T15:00:00Z";
const row = (o: Partial<Record<keyof typeof COL, string>>) => {
  const r: string[] = [];
  Object.assign(r, { [COL.okla]: "990001", [COL.building]: "Tower", [COL.email]: "pat@example.com", [COL.token]: "tok1", [COL.scheduling]: "Sent", [COL.schedSentAt]: `sent ${SENT}` });
  for (const [k, v] of Object.entries(o)) r[COL[k as keyof typeof COL]] = v as string;
  return r;
};
const event = (uri: string, created = "2026-11-21T15:00:00Z") => ({ uri, name: "Inspection", status: "active", start_time: "2026-12-03T16:00:00.000000Z", end_time: "", event_type: "", created_at: created });
const person = (email: string, code = "") => ({ email, name: "", status: "active", tracking: { utm_content: code || null } });

beforeEach(() => {
  Object.assign(m, { rows: [], used: [], active: [], canceled: [], people: {}, appended: [], writes: [], alerts: [] });
});

describe("Calendly sync never drops a booking silently", () => {
  it("unknown email: not placed, reported once with who/when/why", async () => {
    m.rows = [row({})];
    m.active = [event("ev1")];
    m.people.ev1 = [person("stranger@example.com")];
    const r = await syncBookings();
    expect(r.booked).toEqual([]);
    expect(r.notPlaced).toHaveLength(1);
    expect(m.alerts[0][0]).toMatch(/NOT placed/);
    expect(m.alerts[0][1]).toMatch(/stranger@example.com.*Dec 3.*no elevator .* email/);
    expect(m.appended).toEqual([["ev1", expect.any(String), "", "(not placed)", "12/3/2026"]]);
    // Next run: it's on the used tab now → no second alert.
    m.used = [["ev1"]];
    m.alerts = [];
    await syncBookings();
    expect(m.alerts).toEqual([]);
  });
  it("a second booking for an elevator that's already booked is reported", async () => {
    m.rows = [row({ visit: "Booked" })];
    m.active = [event("ev2")];
    m.people.ev2 = [person("pat@example.com", "tok1")];
    await syncBookings();
    expect(m.alerts[0][1]).toMatch(/already has its visit booked/);
  });
  it("a hand-typed email with spaces or capitals still matches", async () => {
    m.rows = [row({ email: "  Pat@Example.COM " })];
    m.active = [event("ev3")];
    m.people.ev3 = [person("pat@example.com")];
    expect((await syncBookings()).booked).toEqual(["990001"]);
    expect(m.alerts).toEqual([]);
  });
  it("a Customer email cell holding a list matches any address in it", async () => {
    m.rows = [row({ email: "office@example.com, Pat@example.com" })];
    m.active = [event("ev6")];
    m.people.ev6 = [person("pat@example.com")];
    expect((await syncBookings()).booked).toEqual(["990001"]);
  });
  it("a cancellation alerts the phone from whichever sync finds it", async () => {
    m.rows = [row({ visit: "Booked", bookingEvent: "ev4", tripDay: "12/3/2026" })];
    m.canceled = [event("ev4")];
    const r = await syncBookings();
    expect(r.cancelled).toEqual(["Tower"]);
    expect(m.alerts).toEqual([["Customer cancelled: Tower", ""]]);
  });
  it("a booking made before this cycle's scheduling email is reported, not placed", async () => {
    m.rows = [row({})];
    m.active = [event("ev5", "2026-11-19T15:00:00Z")];
    m.people.ev5 = [person("pat@example.com", "tok1")];
    await syncBookings();
    expect(m.alerts[0][1]).toMatch(/before this year's scheduling email/);
  });
});
