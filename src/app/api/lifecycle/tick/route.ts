import { advanceAllRows } from "@/lib/advance";
import { rejectUnlessSchedulerOrCron } from "@/lib/schedulerKey";

export const runtime = "nodejs";
export const maxDuration = 60;

// Vercel cron (every 15 minutes) and a manual scheduler-key call. Runs the
// same next-step logic as an in-app save, for every elevator — so a payment
// that cleared in QuickBooks or an unpaid bill 60 days from the next due date
// still move even if nobody opened the app. Emails are not sent here; Make's
// scheduled run remains the safety net for those.

async function handle(req: Request) {
  const denied = await rejectUnlessSchedulerOrCron(req);
  if (denied) return denied;
  try {
    const ran = await advanceAllRows();
    return Response.json({ ok: true, ran });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Tick failed" }, { status: 502 });
  }
}

export const GET = handle;
export const POST = handle;
