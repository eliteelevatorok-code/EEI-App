import { todayNum } from "@/lib/dates";
import { alertItems, readSent, saveSent, sendAlert, sendProblemAlert, type AlertItem } from "@/lib/push";
import { dailyBackup } from "@/lib/backup";
import { rejectUnlessScheduler } from "@/lib/schedulerKey";
import { dropReminders } from "@/lib/reminders";
import { syncBookings } from "@/lib/booking";
import { isMasterOn } from "@/lib/switches";
import { reconcileUnpaid } from "@/lib/payments";

export const runtime = "nodejs";
// Vercel ends the request at this point instead of letting it hang (Make waits 120s).
export const maxDuration = 60;

// Called every hour by the Make "push alerts" scenario.
//
// First run of the day (7am Oklahoma time — Make runs on New York time, 8am–7pm
// there): ONE summary of everything that needs a person today.
// Other hours: buzz only about things that are NEW since the last alert — so a
// task that's still waiting doesn't buzz you every hour.
//
// Tapping an alert: one item → opens that elevator (its "Next step" card has the
// button to act: start the report, call/email). Several → opens the Today tab.
//
// ?summary=1 forces the morning summary; ?dry=1 shows what would be sent
// without sending or remembering anything (for checking the wording).
// ?test=1 sends today's summary right now marked "Test", even with the master
// switch off, and remembers nothing — to prove alerts reach the phones.
async function handle(req: Request) {
  const denied = await rejectUnlessScheduler(req);
  if (denied) return denied;
  const params = new URL(req.url).searchParams;
  const dry = params.has("dry");

  if (params.has("test")) {
    // ?test=1 → the day's summary; ?test=item&n=2 → just the 2nd waiting item,
    // exactly as that single alert would look (tap opens that elevator).
    const items = await alertItems(true);
    const n = Math.max(0, Number(params.get("n") ?? 1) - 1);
    const pick = params.get("test") === "item" && items[n] ? [items[n]] : items;
    const a = pick.length ? compose(pick, true) : null;
    const title = (params.get("test") === "item" ? "" : "Test: ") + (a?.title ?? "nothing needs you right now");
    const result = await sendAlert(title, "", a?.url ?? "/", `eei-test-${Date.now()}`);
    return Response.json({ ok: true, test: true, title, ...result });
  }

  // New Calendly bookings are booked onto their elevators first, so this run's
  // alert includes them (see src/lib/booking.ts). A Calendly problem never
  // stops the alerts.
  let calendly: Awaited<ReturnType<typeof syncBookings>> | { error: string } | null = null;
  if (!dry && (await isMasterOn())) {
    try {
      calendly = await syncBookings(); // alerts cancellations and unplaced bookings itself
    } catch (err) {
      calendly = { error: err instanceof Error ? err.message : String(err) };
    }
  }

  // Bills carried over unpaid from an earlier cycle: check QuickBooks for each
  // (src/lib/payments.ts). A QuickBooks problem never stops the alerts.
  let unpaidPaid: number | { error: string } = 0;
  if (!dry && (await isMasterOn())) {
    try {
      unpaidPaid = await reconcileUnpaid();
    } catch (err) {
      unpaidPaid = { error: err instanceof Error ? err.message : String(err) };
    }
  }

  // The dashboard's daily backup (src/lib/backup.ts) — once a day, never in the
  // way of the alerts. A failed backup buzzes the phone (once a day).
  let backup: Awaited<ReturnType<typeof dailyBackup>> | { error: string } | null = null;
  if (!dry) {
    try {
      backup = await dailyBackup();
    } catch (err) {
      backup = { error: err instanceof Error ? err.message : String(err) };
      await sendProblemAlert("", "(the dashboard)", "daily backup", backup.error).catch(() => {});
    }
  }

  const [items, sent] = await Promise.all([alertItems(), readSent()]);
  // Can't tell what was already sent (Google down?) → stay quiet this hour
  // rather than risk re-sending everything; the next run tries again.
  if (!sent) {
    return Response.json({ ok: true, morning: false, waiting: items.length, alert: null, dry, calendly, unpaidPaid, sent: 0, pruned: 0, quiet: "couldn't read what was already sent" });
  }
  // The first run of the day (Make starts at 7am Oklahoma time) is the summary.
  const morning = params.has("summary") || sent.day !== todayNum();
  const toSend = morning ? items : items.filter((i) => !sent.keys.has(i.key));

  const alert = toSend.length ? compose(toSend, morning) : null;
  let result = { sent: 0, pruned: 0 };
  if (!dry) {
    // Remember today + what's currently waiting (things that went away drop off)
    // FIRST, and only then buzz. If it can't be recorded, don't buzz: otherwise
    // the next hour would think nothing was sent and send it all again.
    try {
      await saveSent(items.map((i) => i.key), sent);
    } catch {
      return Response.json({ ok: true, morning, waiting: items.length, alert: null, dry, calendly, unpaidPaid, sent: 0, pruned: 0, quiet: "couldn't record what's being sent" });
    }
    if (alert) result = await sendAlert(alert.title, alert.body, alert.url, alert.tag);
    // A reminder that reached a phone is done — it mustn't come back tomorrow.
    if (result.sent) await dropReminders(toSend.filter((i) => i.key.startsWith("remind:")).map((i) => i.key.slice(7)));
  }
  return Response.json({ ok: true, morning, waiting: items.length, alert, dry, calendly, unpaidPaid, backup, ...result, ...(dry ? { items } : {}) });
}

// One short line per alert — Robert reads the title and taps. The screen it
// opens has the details and the button to act, so the alert itself carries none.
//   one thing  → its own line, e.g. "Inspection today: Guymon Senior Center"; opens that elevator
//   several    → "7 things need you today"; opens the Today tab (the list, each with its action)
function compose(list: AlertItem[], morning: boolean) {
  if (list.length === 1) {
    const i = list[0];
    return { title: i.title, body: "", url: i.okla ? `/?open=${encodeURIComponent(i.okla)}` : "/?tab=today", tag: `eei-${i.key}` };
  }
  return {
    title: morning ? `${list.length} things need you today` : `${list.length} new things need you`,
    body: "",
    url: "/?tab=today",
    tag: "eei-summary",
  };
}

export const GET = handle;
export const POST = handle;
