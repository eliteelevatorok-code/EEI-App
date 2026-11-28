import { writeConfig } from "@/lib/config";
import { sendProblemAlert } from "@/lib/push";
import { LAST_CHECK } from "@/lib/switches";

// ONE alert for a real outage (Stephen, 2026-11-28).
//
// Make no longer reports a failed master-switch check — it used to call this
// same app to say so, which can't work while the app is the thing that's down,
// and it turned one outage into an alert every 15 minutes. Instead the app
// notices afterwards: every scheduled check (/api/switches/master, every 15
// minutes) looks at when the last one got through. If there's a gap of more than
// GAP, the checks were missed — the app (or Make) wasn't working — so it buzzes
// ONCE (the usual once-a-day-per-problem rule) on the first check that gets
// through again.
//
// Only while the master switch is On (when it's Off, missed checks don't matter
// and nothing is written). The time is saved at most once an hour (RECORD_EVERY),
// in Config row "lastCheck", so the sheet isn't rewritten every 15 minutes.
// Turning the master switch On resets it (switches.ts), so a long pause doesn't
// look like an outage.

export { LAST_CHECK };
export const RECORD_EVERY = 60 * 60_000;
export const GAP = 3 * 60 * 60_000; // checks run every 15 min; 3 hours = clearly not a blip

const okTime = (ms: number) =>
  new Date(ms).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export async function noteCheck(cfg: Map<string, string>, masterOn: boolean, now = new Date()): Promise<{ recorded: boolean; alerted: boolean }> {
  if (!masterOn) return { recorded: false, alerted: false };
  const prev = Date.parse(cfg.get(LAST_CHECK) ?? "");
  const age = Number.isNaN(prev) ? Infinity : now.getTime() - prev;
  if (age < RECORD_EVERY) return { recorded: false, alerted: false };
  // Record first: if this write fails, say nothing (next check tries again).
  await writeConfig(LAST_CHECK, now.toISOString());
  if (!Number.isFinite(age) || age <= GAP) return { recorded: true, alerted: false };
  const r = await sendProblemAlert(
    "",
    "(every elevator)",
    "scheduled checks",
    `there's been no automatic check since ${okTime(prev)} (Oklahoma time) — the app wasn't answering. It's working again and has picked up where it left off`,
  );
  return { recorded: true, alerted: r.sent > 0 };
}
