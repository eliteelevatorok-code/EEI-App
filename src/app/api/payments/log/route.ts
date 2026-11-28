import { logPayment } from "@/lib/payments";
import { rejectUnlessScheduler } from "@/lib/schedulerKey";
import { sendProblemAlert } from "@/lib/push";
import { FIRST_ROW, NoSuchRow, cell, readRow, rowForMake } from "@/lib/sheet";

export const runtime = "nodejs";
// Vercel ends the request at this point instead of letting it hang (Make waits 120s).
export const maxDuration = 60;

// Called by the Make "daily lifecycle" scenario right before the yearly reset
// (route "New timer set"): /api/payments/log?row=N saves row N's payment to the
// Payments tab (see src/lib/payments.ts). Scheduler key required (public route).
async function handle(req: Request) {
  const denied = await rejectUnlessScheduler(req);
  if (denied) return denied;
  const n = Number(new URL(req.url).searchParams.get("row") ?? "");
  if (!Number.isInteger(n) || n < FIRST_ROW) return Response.json({ error: "bad row" }, { status: 400 });
  try {
    // &okla=… (recommended): check the row still holds that elevator — see rowForMake.
    const res = await logPayment(await rowForMake(n, new URL(req.url).searchParams.get("okla")));
    if (res.refused) {
      // Not logged, and the phone hears about it (once a day until fixed). The
      // 409 only holds Make's reset once module 16 filters on this answer
      // ({{105.statusCode}} = 200) — see src/lib/payments.ts.
      const r = await readRow(n).catch(() => [] as string[]);
      await sendProblemAlert(cell(r, "okla"), cell(r, "building"), "yearly restart", res.refused).catch(() => {});
      return Response.json({ ok: false, error: res.refused }, { status: 409 });
    }
    return Response.json({ ok: true, ...res });
  } catch (err) {
    if (err instanceof NoSuchRow) return Response.json({ ok: true, logged: false, skipped: err.message });
    // The reset still goes ahead (Make moves on), so say so on Robert's phone.
    const message = err instanceof Error ? err.message : "failed";
    const r = await readRow(n).catch(() => [] as string[]);
    await sendProblemAlert(cell(r, "okla"), cell(r, "building"), "payment log", message).catch(() => {});
    return Response.json({ error: message }, { status: 502 });
  }
}

export const GET = handle;
export const POST = handle;
