import { readRows, cell, COL, FIRST_ROW, TAB, letter, schedSentTime, type Col } from "@/lib/sheet";
import { appendRow, readRange, writeCells } from "@/lib/google";
import { OK_TZ, calendlyConfigured, invitees, listEvents, me } from "@/lib/calendly";
import { sendAlert } from "@/lib/push";

// CALENDLY BOOKINGS (Robert, 2026-10-14/15). A customer picks a day on Calendly →
// the visit is booked: Visit = Booked, Trip day = that day. No one is asked —
// Robert marks the days he can't do as busy in his Google Calendar (Calendly
// won't offer them), and anything else is a phone call to reschedule.
// A customer who cancels (or reschedules) in Calendly undoes the booking, and
// Robert's phone is told.
//
// AIRTIGHT (no phantom bookings, whatever is clicked or edited): a Calendly
// booking books an elevator ONLY if all of these hold —
//   1. it has never been used before: every booking the app books onto an
//      elevator goes on the "Calendly used" tab, which nothing in the app or the
//      automation ever clears;
//   2. that elevator's scheduling email went out THIS cycle (Scheduling = Sent,
//      with its "sent at" time in col BT) and its visit isn't already booked or
//      inspected — a reset elevator has none, so nothing can land on it;
//   3. the booking was made AFTER that scheduling email went out.
//
// NOTHING SILENT (stress test round 2, 2026-11-28): a booking that can't be
// placed — unknown email, an elevator that's already booked, a link from before
// this cycle's scheduling email — used to be skipped without a word, so a
// customer could book a day and nobody would come. Now it goes on the "Calendly
// used" tab marked "not placed" (so it's reported ONCE) and Robert's phone is
// told who booked which day and why it didn't land, to book it by hand. A
// cancellation alerts the phone whichever sync found it (the hourly run or
// Settings — Settings used to undo the booking without telling anyone).
//
// Sheet: BR bookedAt = the booked time (ISO UTC), BS bookingEvent = the Calendly
// event (so a cancellation can be matched back to the elevator).

export const USED_TAB = "Calendly used"; // A event | B used on (ISO) | C OK # | D building | E booked day

const clock = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-US", { timeZone: OK_TZ, ...opts });
// "10/21/2026" (Oklahoma date) — the dashboard's Trip day format.
const tripDate = (iso: string) => clock(iso, { month: "numeric", day: "numeric", year: "numeric" });

type Row = string[];

// Rule 2 (+ rule 3 for a booking made at `madeAt`): can this elevator take a booking?
function canBook(r: Row, madeAt: number): boolean {
  if (!cell(r, "okla") || cell(r, "scheduling") !== "Sent") return false;
  const v = cell(r, "visit");
  if (v === "Booked" || v === "Inspected") return false;
  const sent = schedSentTime(cell(r, "schedSentAt"));
  return sent !== null && madeAt >= sent;
}

// Emails compare without case or stray spaces (a hand-typed " Pat@X.com" matched nothing).
const normEmail = (e: string) => e.trim().toLowerCase();
// The Customer email cell may hold a list ("a@x.com, b@y.com" — the forms allow
// it); a booking by ANY of them counts.
const rowEmails = (r: Row) => cell(r, "email").split(/[,;]/).map(normEmail).filter(Boolean);
const sharesEmail = (r: Row, emails: Set<string>) => rowEmails(r).some((e) => emails.has(e));

// Why a booking found no elevator — for the phone alert.
function whyNotPlaced(rows: Row[], people: { email: string; code: string }[], madeAt: number): string {
  const emails = new Set(people.map((p) => normEmail(p.email)).filter(Boolean));
  const mine = rows.filter((r) => cell(r, "okla") && (people.some((p) => p.code && p.code === cell(r, "token")) || sharesEmail(r, emails)));
  if (!mine.length) return "no elevator on the dashboard has that customer's email";
  if (mine.some((r) => ["Booked", "Inspected"].includes(cell(r, "visit")))) return `${cell(mine[0], "building")} already has its visit booked or done`;
  if (mine.every((r) => cell(r, "scheduling") !== "Sent")) return `${cell(mine[0], "building")} hasn't had this year's scheduling email`;
  const sent = schedSentTime(cell(mine[0], "schedSentAt"));
  if (sent !== null && madeAt < sent) return `it was booked before this year's scheduling email went out`;
  return `it couldn't be matched to ${cell(mine[0], "building")}`;
}

// Which elevators a Calendly booking belongs to. The link in the scheduling
// email carries the elevator's link code (utm_content); a booking without it
// matches by the customer's email instead. Other elevators of the same customer
// at the same building go along (one visit) — each must pass the same rules.
function matchRows(rows: Row[], people: { email: string; code: string }[], madeAt: number): number[] {
  const ok = (r: Row) => canBook(r, madeAt);
  let hit = rows.findIndex((r) => ok(r) && people.some((p) => p.code && p.code === cell(r, "token")));
  if (hit === -1) {
    const emails = new Set(people.map((p) => normEmail(p.email)).filter(Boolean));
    hit = rows.findIndex((r) => ok(r) && sharesEmail(r, emails));
  }
  if (hit === -1) return [];
  const h = rows[hit];
  const same = (r: Row) => ok(r) && sharesEmail(r, new Set(rowEmails(h))) && cell(r, "building") === cell(h, "building");
  return rows.map((r, i) => (i === hit || same(r) ? i : -1)).filter((i) => i !== -1);
}

// Every hour (from /api/push/run) and when Settings opens (/api/calendly), while
// the master switch is on: book new Calendly bookings onto their elevators, and
// undo ones the customer cancelled. `cancelled` = buildings whose booked visit
// the customer cancelled (Robert's phone is told).
export async function syncBookings(): Promise<{ booked: string[]; cancelled: string[]; notPlaced: string[] }> {
  const out = { booked: [] as string[], cancelled: [] as string[], notPlaced: [] as string[] };
  if (!calendlyConfigured()) return out;
  const user = await me();
  const since = new Date(Date.now() - 60 * 60_000); // a booking for the next hour still counts
  const [active, canceled] = await Promise.all([listEvents(user, "active", since), listEvents(user, "canceled", since)]);
  const rows = await readRows();
  const used = new Set((await readRange(`'${USED_TAB}'!A2:A`)).map((r) => (r[0] ?? "").trim()).filter(Boolean));
  const writes: [string, string][] = [];
  const set = (i: number, c: Col, v: string) => writes.push([`${TAB}!${letter(COL[c])}${FIRST_ROW + i}`, v]);

  // Cancelled by the customer (or rescheduled — Calendly cancels the old one).
  // This only ever UN-books, never books.
  const gone = new Set(canceled.map((e) => e.uri));
  rows.forEach((r, i) => {
    const ev = cell(r, "bookingEvent");
    if (!ev || !gone.has(ev)) return;
    if (cell(r, "visit") === "Booked") {
      set(i, "visit", "");
      set(i, "tripDay", "");
      // The access reminder was for the cancelled day: clear it (and any fast
      // track of it) so a new booking gets its own reminder (Robert, 2026-10-28).
      set(i, "accessReminder", "");
      set(i, "ftAccess", "");
      out.cancelled.push(cell(r, "building"));
      r[COL.visit] = "";
    }
    set(i, "bookedAt", "");
    set(i, "bookingEvent", "");
    r[COL.bookingEvent] = "";
  });

  // New bookings → booked (only when all three rules hold).
  const newlyUsed: string[][] = [];
  const notPlaced: string[][] = [];
  for (const ev of active) {
    if (used.has(ev.uri)) continue; // rule 1
    const madeAt = Date.parse(ev.created_at);
    if (Number.isNaN(madeAt)) continue;
    const people = (await invitees(ev))
      .filter((p) => p.status === "active")
      .map((p) => ({ email: p.email ?? "", code: p.tracking?.utm_content ?? "" }));
    const hits = matchRows(rows, people, madeAt);
    if (!hits.length) {
      // Reported once: marked used ("not placed"), then the phone is told.
      used.add(ev.uri);
      const who = people.map((p) => p.email).filter(Boolean).join(", ") || "someone";
      const day = clock(ev.start_time, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      const why = whyNotPlaced(rows, people, madeAt);
      notPlaced.push([ev.uri, new Date().toISOString(), "", "(not placed)", tripDate(ev.start_time)]);
      out.notPlaced.push(`${who} for ${day}: ${why}`);
      continue;
    }
    used.add(ev.uri);
    for (const i of hits) {
      set(i, "visit", "Booked");
      set(i, "tripDay", tripDate(ev.start_time));
      set(i, "bookedAt", ev.start_time.replace(/\.\d+Z$/, "Z"));
      set(i, "bookingEvent", ev.uri);
      rows[i][COL.bookingEvent] = ev.uri;
      rows[i][COL.visit] = "Booked";
      out.booked.push(cell(rows[i], "okla"));
      newlyUsed.push([ev.uri, new Date().toISOString(), cell(rows[i], "okla"), cell(rows[i], "building"), tripDate(ev.start_time)]);
    }
  }
  // Mark the bookings used FIRST: if anything after this fails, the worst case
  // is a booking that didn't land (fixed by hand) — never one that lands twice.
  for (const u of [...newlyUsed, ...notPlaced]) await appendRow(`'${USED_TAB}'!A:E`, u);
  // Dates as dates (Trip day), everything else exactly as written.
  const tripCol = `${TAB}!${letter(COL.tripDay)}`;
  const dates = writes.filter(([a]) => a.startsWith(tripCol) && /^\d+$/.test(a.slice(tripCol.length)));
  const rest = writes.filter((w) => !dates.includes(w));
  if (rest.length) await writeCells(rest, true);
  if (dates.length) await writeCells(dates);
  // Only after the sheet is right. A failed alert never undoes the sync.
  const tell = async (title: string, body: string) => {
    await sendAlert(title, body, "/?tab=today", `eei-cal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`).catch((e) => console.error("[booking] alert failed:", e));
  };
  for (const b of out.cancelled) await tell(`Customer cancelled: ${b}`, "");
  for (const n of out.notPlaced) await tell("Calendly booking NOT placed — book it by hand", n);
  return out;
}
