import { readConfig } from "@/lib/config";
import { elevatorLayoutProblems } from "@/lib/google";
import { LayoutError } from "@/lib/layout";
import { sendProblemAlert } from "@/lib/push";
import { noteCheck } from "@/lib/heartbeat";
import { masterState } from "@/lib/switches";
import { sendProblemAlert } from "@/lib/push";
import { rejectUnlessScheduler } from "@/lib/schedulerKey";
import { fillMissingTokens } from "@/lib/sheet";
import { fastTrackDue, isNormalCheck } from "@/lib/tick";

export const runtime = "nodejs";
// Vercel ends the request at this point instead of letting it hang (Make waits 120s).
export const maxDuration = 60;

// Called by the Make "daily lifecycle" scenario (module #101) first thing on
// every check (every 15 minutes). Every route only fires when this says "On" —
// so pausing the master switch in the app halts all automatic steps. Also says
// whether this check reads the dashboard at all (run) and whether it does the
// normal hourly work (normal) — see src/lib/tick.ts. Text values ("On"/"Off",
// "Yes"/"No") so Make filters can compare them directly. Also fills missing
// link tokens first (rows typed straight into the sheet).
async function handle(req: Request) {
  const denied = await rejectUnlessScheduler(req);
  if (denied) return denied;
  // Columns moved in the Elevators tab? Make reads them by position too, so the
  // whole automation is held (master "Off") and Robert gets ONE alert a day until
  // they're put back (src/lib/layout.ts). If the header can't be read at all
  // (Google down), carry on as before — that's reported elsewhere.
  const moved = await elevatorLayoutProblems(true).catch(() => [] as string[]);
  if (moved.length) {
    const why = new LayoutError(moved).message;
    console.error("[layout]", why);
    await sendProblemAlert("", "The dashboard", "the automation", why).catch(() => null);
    return Response.json({ master: "Off", filled: 0, normal: "No", run: "No", problem: why });
  }
  // Give any hand-typed elevator its link token first (see fillMissingTokens).
  // A failure here must never stop the run — it only delays that elevator's emails.
  const filled = await fillMissingTokens().catch((e) => {
    console.error("[tokens] couldn't fill missing link tokens:", e);
    return 0;
  });
  const cfg = await readConfig();
  const state = masterState(cfg);
  const master = state.on ? "On" : "Off";
  // A master switch nobody can read ("of", "maybe", blank) holds everything —
  // and says so once a day, so a typo can't silently stop or run the business.
  if (state.unreadable !== undefined) {
    await sendProblemAlert("", "The master switch", "the automation", `the master switch says "${state.unreadable}", so everything is paused — set it to On or Off in the app`).catch(() => null);
  }
  // Checks were missed (an outage)? One alert, now that they get through again.
  // Never stops or delays the answer Make is waiting for beyond its time limits.
  await noteCheck(cfg, master === "On").catch((e) => console.error("[heartbeat]", e));
  const normal = isNormalCheck();
  // Only look for a due fast track when this isn't already an hourly check.
  const fast = master === "On" && !normal ? await fastTrackDue().catch(() => false) : false;
  const yes = (b: boolean) => (b ? "Yes" : "No");
  return Response.json({ master, filled, normal: yes(normal), run: yes(master === "On" && (normal || fast)) });
}

export const GET = handle;
export const POST = handle;
