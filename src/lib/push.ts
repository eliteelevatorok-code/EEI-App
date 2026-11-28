import webpush from "web-push";
import { appendRow, readRange, writeCells } from "@/lib/google";
import { readConfig, writeConfig } from "@/lib/config";
import { cell, readRows } from "@/lib/sheet";
import { isMasterOn, isRowPaused } from "@/lib/switches";
import { finishedReport } from "@/lib/report";
import { safetyAnswer } from "@/lib/records";
import { duplicateOklas, rowIssues } from "@/lib/rowHealth";
import { dueReminders, readReminders } from "@/lib/reminders";
import { readUnpaid } from "@/lib/payments";
import { LIMIT } from "@/lib/timeLimit";
import { addDays, dayNum, dayNumOf, fromDayNum, todayNum } from "@/lib/dates";

// Phone alerts (web push). The signing keys and the scheduler secret live in the
// dashboard's private Config tab, which only the app's Google robot account can
// read. Each subscribed phone is one row in the PushSubs tab.

// runSecretNext: the NEXT scheduler key during a rotation (Config row
// pushRunSecretNext). While it's set, the scheduled endpoints accept either key, so
// the Make scenarios can be moved over one at a time with no refused runs
// (docs/ops-runbook.md, "Rotate the scheduler key").
type PushConfig = { publicKey: string; privateKey: string; contact: string; runSecret: string; runSecretNext: string };

// Read from Config and reused for a few minutes (CONFIG_TTL). It used to be read
// ONCE per server instance for its whole life (stress test round 2, 2026-11-28):
// after a key was changed in Config — say the scheduler key was rotated because
// it leaked — old server instances kept accepting the old key and refusing the
// new one, at random, for hours; and an instance that started while the
// pushRunSecret row was blank or being edited refused every scheduled call
// until it happened to restart. Now a change is picked up within minutes, and a
// blank scheduler key is never kept (it's read again on the next call).
export const CONFIG_TTL = 5 * 60_000;
let cached: { at: number; cfg: PushConfig } | null = null;
export async function getPushConfig(now = Date.now()): Promise<PushConfig> {
  if (cached && now - cached.at < CONFIG_TTL && cached.cfg.runSecret) return cached.cfg;
  const map = await readConfig();
  const cfg = {
    publicKey: map.get("vapidPublic") ?? "",
    privateKey: map.get("vapidPrivate") ?? "",
    contact: map.get("pushContact") ?? "mailto:elite.elevator.ok@gmail.com",
    runSecret: (map.get("pushRunSecret") ?? "").trim(),
    runSecretNext: (map.get("pushRunSecretNext") ?? "").trim(),
  };
  cached = { at: now, cfg };
  return cfg;
}

type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };

// PushSubs columns: A endpoint (the phone's address at Google's push service),
// B the full subscription, C when it was added, D "gone …" once Google says that
// address no longer works.
//
// Save a phone's subscription. Returns:
//   "saved" — new, added to the list
//   "known" — already on the list and working
//   "gone"  — Google already said this address is dead, so the phone must get a
//             FRESH sign-up (push-client.ts does that on its own, no tap needed)
export async function saveSubscription(sub: Sub): Promise<"saved" | "known" | "gone"> {
  const rows = await readRange("PushSubs!A2:D");
  const hit = rows.find((r) => (r[0] ?? "") === sub.endpoint);
  if (hit) return hit[3] ? "gone" : "known";
  await appendRow("PushSubs!A:D", [sub.endpoint, JSON.stringify(sub), new Date().toISOString(), ""]);
  return "saved";
}

async function getSubscriptions(): Promise<{ sub: Sub; row: number }[]> {
  const rows = await readRange("PushSubs!A2:D");
  const out: { sub: Sub; row: number }[] = [];
  rows.forEach((r, i) => {
    if (!r[1] || r[3]) return; // blank, or marked gone
    try {
      out.push({ sub: JSON.parse(r[1]) as Sub, row: 2 + i });
    } catch {
      /* skip bad row */
    }
  });
  return out;
}

// Google's push service said this phone's address no longer works (404/410 —
// e.g. Google refreshed it, or the app was reinstalled). Keep the address but
// mark it gone, so when that phone next opens the app it's told to sign up fresh.
async function dropSubscription(row: number): Promise<void> {
  await writeCells([
    [`PushSubs!B${row}`, ""],
    [`PushSubs!D${row}`, `gone ${new Date().toISOString()}`],
  ]);
}

// ---- what needs a human, read from the Elevators tab ----

// One thing that needs a PERSON. The automation sends the emails and invoices,
// and the PO/maintenance forms and QuickBooks handle their own steps — so only
// these things buzz the phone:
//   inspect — a visit is booked: go do the inspection
//   chase   — no answer yet on the safety test (asked of American Elevator, or the customer)
//   report  — the visit is marked done but its report was never finished (so it can't be emailed)
//   overdue — past the due date and no visit booked or done
//   nopass  — the safety-test answer was No (no passing test in 12 months)
//   noprice — no price on it, inside the 60-day window (the quote — or, for
//             "Invoice only", the bill — can't go out)
//   noemail — no customer email, inside the 60-day window: every step is an
//             email, so nothing would ever go out (logic audit, 2026-10-28)
//   nodue   — no due date on an elevator that has never had a report, so the
//             yearly emails never start. (A blank due date after a report is
//             on purpose: a Red Tag / Scrapped / Inactive finish clears it.)
//   unpaid  — a bill carried over unpaid when next year's cycle started (payments.ts)
//   remind  — a reminder Robert set through the assistant (see reminders.ts)
// Each alert is ONE short line — what and which building. Tapping it opens the
// elevator, whose "Next step" card explains and has the button to act.
// `key` identifies the item so the same thing isn't announced twice.
export type AlertItem = { key: string; okla: string; building: string; title: string };

// yyyymmdd + n days → yyyymmdd.
const addDaysNum = (n: number, days: number) => dayNum(addDays(fromDayNum(n), days));

// "10/3/2026" → "Sat, Oct 3" (short, for a one-line alert).
function shortDate(n: number): string {
  const d = new Date(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100);
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

// Everything that needs a person right now. Master switch off = nothing
// (`ignoreMaster` is only for the test alert — see /api/push/run?test=1).
export async function alertItems(ignoreMaster = false): Promise<AlertItem[]> {
  if (!ignoreMaster && !(await isMasterOn())) return [];
  const today = todayNum();
  const out: AlertItem[] = [];
  const rows = await readRows();
  const dups = duplicateOklas(rows);
  for (const r of rows) {
    const okla = cell(r, "okla");
    if (!okla) continue;
    // Hand-edit problems first — even on a paused row (a mistyped "off" is one of them).
    for (const i of rowIssues(r)) out.push({ key: i.key, okla, building: cell(r, "building"), title: i.title });
    if (dups.has(okla)) out.push({ key: `dupokla:${okla}`, okla, building: cell(r, "building"), title: `OK # ${okla} is on more than one row — everything would be sent twice; delete or renumber one` });
    if (isRowPaused(r)) continue; // a paused elevator
    const building = cell(r, "building");
    const visit = cell(r, "visit");
    const add = (key: string, title: string) => out.push({ key, okla, building, title });
    if (visit === "Booked") {
      const trip = cell(r, "tripDay");
      const when = dayNumOf(trip);
      add(
        `inspect:${okla}:${trip}`,
        when === today ? `Inspection today: ${building}` : when ? `Booked ${shortDate(when)}: ${building}` : `Visit booked: ${building}`,
      );
    }
    if (cell(r, "maintConfirm") === "Waiting") add(`chase:${okla}`, `Safety test missing: ${building}`);
    // The answer was No (no passing test in 12 months) — a person has to decide what happens.
    if (safetyAnswer(cell(r, "safetyTest")) === "No" && visit !== "Inspected") add(`nopass:${okla}`, `No passing safety test: ${building}`);
    // No price → the quote (and later the bill) can't go out. Flag it once it's inside the 60-day window.
    const dueIn = dayNumOf(cell(r, "due"));
    if (!/[1-9]/.test(cell(r, "price")) && cell(r, "quote") !== "Sent" && dueIn && dueIn <= addDaysNum(today, 60)) add(`noprice:${okla}`, `Price missing: ${building}`);
    if (!cell(r, "email") && visit !== "Inspected" && dueIn && dueIn <= addDaysNum(today, 60)) add(`noemail:${okla}`, `Customer email missing: ${building}`);
    if (!cell(r, "due") && visit !== "Inspected" && !cell(r, "lastReport") && !cell(r, "reportFile")) add(`nodue:${okla}`, `Due date missing: ${building}`);
    if (visit === "Inspected" && cell(r, "report") !== "Sent") {
      // The report email (customer + state) waits for the finished report. If
      // Drive can't be checked right now, say nothing rather than guess.
      const done = await finishedReport(r).catch(() => true);
      if (!done) add(`report:${okla}:${cell(r, "tripDay")}`, `Report not finished: ${building}`);
    }
    const due = dayNumOf(cell(r, "due"));
    if (due && due < today && visit !== "Booked" && visit !== "Inspected") add(`overdue:${okla}:${cell(r, "due")}`, `Past due: ${building}`);
  }
  // Bills carried over unpaid when next year's cycle started (lib/payments.ts).
  for (const b of await readUnpaid().catch(() => [])) { // a busy Google never stops the other alerts
    if (!b.paidOn) out.push({ key: `unpaid:${b.okla}:${b.invoice || b.tripDay}`, okla: b.okla, building: b.building, title: `Still unpaid from last time: ${b.building}` });
  }
  // Robert's own reminders whose time has come (set through the assistant).
  for (const r of dueReminders(await readReminders())) out.push({ key: `remind:${r.id}`, okla: r.okla ?? "", building: "", title: `Reminder: ${r.text}` });
  return out;
}

// What was already announced, kept in the Config tab (row "alertsSent"): the
// day of the last run and the item keys announced. Only items NOT in it are
// new; items that went away drop out, so if one comes back it's announced again.
// A new day means the next run is the morning summary.
//
// Fail-safe (Stephen, 2026-11-28 — one alert per real thing, never repeats):
// if this record can't be READ, readSent says null and the caller stays quiet
// that hour (it used to treat that as "a new day" and re-send everything). A
// value that reads fine but isn't valid JSON counts as empty (it gets rewritten).
export type Sent = { day: number; keys: Set<string> };
const SENT = "alertsSent";
export async function readSent(): Promise<Sent | null> {
  let raw: string;
  try {
    raw = (await readConfig()).get(SENT) || "{}";
  } catch {
    return null;
  }
  try {
    const v = JSON.parse(raw) as { day?: number; keys?: string[] };
    return { day: v.day ?? 0, keys: new Set(v.keys ?? []) };
  } catch {
    return { day: 0, keys: new Set() };
  }
}
// Record today + what's waiting, BEFORE anything is sent. Skips the write when
// it would store exactly what's already there. Throws if the write fails (the
// caller must then not send).
export async function saveSent(keys: string[], prev: Sent): Promise<void> {
  const day = todayNum();
  const same = prev.day === day && prev.keys.size === new Set(keys).size && keys.every((k) => prev.keys.has(k));
  if (same) return;
  await writeConfig(SENT, JSON.stringify({ day, keys }));
}

// ---- when the automation can't finish a step for one elevator ----
// The Make automation skips that elevator (every other one keeps going) and
// calls /api/push/problem, which lands here. Each problem buzzes the phone once a
// day — Make retries every hour, and it shouldn't buzz every hour.

// Make's error text, said the way a person would.
function plainReason(error: string): string {
  const e = error.toLowerCase();
  if (e.startsWith("there's ")) return error; // already said plainly by the app
  if (e.includes("columns have moved")) return "columns were moved in the Elevators tab, so everything is on hold — undo the move and it starts again";
  if (e.includes("invalid_grant")) return "the QuickBooks connection needs signing in again";
  if (e.includes("not a valid date")) return "a date on it isn't a real date";
  if (e.includes("email") || e.includes("recipient") || e.includes("invalid to")) return "the email address doesn't look right";
  if (e.includes("quota") || e.includes("rate limit") || e.includes("429")) return "Google was busy — it will try again";
  if (e.includes("timeout") || e.includes("timed out") || e.includes("econn")) return "a connection timed out — it will try again";
  return error.length > 140 ? error.slice(0, 140) + "…" : error || "an unknown error";
}

// Once a day per problem, and fail-safe: the problem is recorded as announced
// BEFORE the phone is buzzed. If that record can't be read or written (e.g.
// Google is down — usually the very problem being reported), nothing is sent:
// a missed alert is better than one every hour (Stephen, 2026-11-28). Never
// throws, so a failing alert can't break the step that called it.
const PROBLEMS = "problemsSent";
export async function sendProblemAlert(
  okla: string,
  building: string,
  step: string,
  error: string,
): Promise<{ sent: number; repeat: boolean; quiet?: string }> {
  const key = `${okla}:${step}`;
  let raw: string;
  try {
    raw = (await readConfig()).get(PROBLEMS) || "{}";
  } catch {
    return { sent: 0, repeat: false, quiet: "couldn't read which problems were already announced" };
  }
  let seen: { day?: number; keys?: string[] } = {};
  try {
    seen = JSON.parse(raw);
  } catch {
    /* unreadable value: start the day's list fresh (it's rewritten below) */
  }
  const today = todayNum();
  const keys = seen.day === today ? (seen.keys ?? []) : [];
  if (keys.includes(key)) return { sent: 0, repeat: true };
  try {
    await writeConfig(PROBLEMS, JSON.stringify({ day: today, keys: [...keys, key] }));
  } catch {
    return { sent: 0, repeat: false, quiet: "couldn't record the problem as announced" };
  }
  const name = building || `OK# ${okla}`;
  const { sent } = await sendAlert(
    `Problem: ${name}`,
    `${step[0].toUpperCase()}${step.slice(1)} didn't go through — ${plainReason(error)}.`,
    okla ? `/?open=${encodeURIComponent(okla)}` : "/",
    `eei-problem-${key}`,
  ).catch(() => ({ sent: 0 }));
  return { sent, repeat: false };
}

// Send an alert to every subscribed phone. Prunes dead subscriptions.
// `tag`: a newer alert with the same tag replaces the older one on the phone
// instead of stacking (the morning summary uses one tag; each item its own).
export async function sendAlert(
  title: string,
  body: string,
  url = "/",
  tag = "eei-summary",
): Promise<{ sent: number; pruned: number }> {
  const cfg = await getPushConfig();
  if (!cfg.publicKey || !cfg.privateKey) return { sent: 0, pruned: 0 };
  webpush.setVapidDetails(cfg.contact, cfg.publicKey, cfg.privateKey);
  const subs = await getSubscriptions();
  const payload = JSON.stringify({ title, body, url, tag });
  let sent = 0, pruned = 0;
  for (const { sub, row } of subs) {
    try {
      // urgency "high": deliver now even if the phone is idle (Android holds
      // normal-priority messages until the phone wakes). TTL: give up after 12 hours.
      await webpush.sendNotification(sub, payload, { urgency: "high", TTL: 12 * 60 * 60, timeout: LIMIT.push });
      sent++;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await dropSubscription(row);
        pruned++;
      } else {
        // Anything else is logged, never swallowed silently.
        console.error(`[alerts] couldn't reach a phone (row ${row}): status ${status ?? "?"} ${err instanceof Error ? err.message : ""}`);
      }
    }
  }
  return { sent, pruned };
}
