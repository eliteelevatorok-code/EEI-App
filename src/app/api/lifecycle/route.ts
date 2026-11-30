import { afterWrite } from "@/lib/advance";
import { writeCell } from "@/lib/google";
import { toIsoDate } from "@/lib/records";
import { LIFECYCLE_DEFS } from "@/lib/roster";
import { FIRST_ROW, NoSuchRow, TAB, cell, readRow, requireElevatorRow, writeRow } from "@/lib/sheet";
import { fieldProblem, tripDayProblem } from "@/lib/fields";
import { LayoutError } from "@/lib/layout";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST { row, okla, col, value } → set one lifecycle cell (the profile screen's
// "tap a step to change it"). Guarded: lifecycle columns only; never the locked
// Report step (it's set only once the report has been emailed); the value must
// be one of that step's choices (or blank to clear); the Trip day must be a real
// date (saved M/D/YYYY); and the OK # must match, so a moved row can't be hit.
//
// `from` (optional): the value this screen showed. If the cell holds something
// else now — another tab or phone, the automation, or a hand edit changed it —
// nothing is written (409) and the screen asks for a refresh. Stress test round
// 2 (2026-11-28): a stale tab clearing "Sent" made Make send that email AGAIN,
// and a stale "Booked" could undo a Calendly cancellation.
export async function POST(req: Request) {
  let body: { row?: number; okla?: string; col?: string; value?: string; from?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { row, col } = body;
  if (!Number.isInteger(row) || (row as number) < FIRST_ROW || (row as number) > 100000) {
    return Response.json({ error: "Bad row" }, { status: 400 });
  }
  if (!String(body.okla ?? "").trim()) return Response.json({ error: "Missing elevator" }, { status: 400 });
  const def = LIFECYCLE_DEFS.find((d) => d.col === col);
  if (!def) return Response.json({ error: "Column not editable here" }, { status: 400 });
  if (def.locked) {
    return Response.json({ error: def.key === "newTimer" ? "Next year set up is set automatically after a payment." : "The report step is set automatically once the report has been emailed." }, { status: 400 });
  }
  if (typeof body.value !== "string" || body.value.length > 200) return Response.json({ error: "Bad value" }, { status: 400 });
  if (body.from !== undefined && (typeof body.from !== "string" || body.from.length > 200)) return Response.json({ error: "Bad value" }, { status: 400 });
  let value = body.value.trim();
  if (value && def.date) {
    const iso = toIsoDate(value);
    const [y, m, d] = iso.split("-").map(Number); // Date.UTC rolls month 13 over instead of throwing → mismatch → refused
    const ok = !!iso && new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === iso;
    if (!ok) return Response.json({ error: "Pick a real date." }, { status: 400 });
    value = `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}/${iso.slice(0, 4)}`;
    const far = def.key === "tripDay" ? fieldProblem("tripDay", value) : null; // 1900 / 2099 were accepted
    if (far) return Response.json({ error: far }, { status: 400 });
  } else if (value && !def.options.includes(value)) {
    return Response.json({ error: `${def.label} can only be ${def.options.map((o) => `"${o}"`).join(" or ")} (or cleared).` }, { status: 400 });
  }
  try {
    const at = await requireElevatorRow(row as number, body.okla); // the right elevator, even if rows moved
    if (def.key === "tripDay" && value) {
      const r = await readRow(at);
      const recording = cell(r, "visit") === "Inspected" || cell(r, "report") === "Sent";
      const past = tripDayProblem(value, recording);
      if (past) return Response.json({ error: past }, { status: 400 });
    }
    if (typeof body.from === "string") {
      const now = cell(await readRow(at), def.key);
      if (now !== body.from.trim()) {
        return Response.json(
          { error: `${def.label} was changed to ${now ? `"${now}"` : "blank"} since this screen loaded (another tab, the automation, or the sheet). Nothing was saved — refresh and try again.`, current: now },
          { status: 409 },
        );
      }
    }
    // Paid starts next year's cycle (Make's yearly reset) and logs the payment.
    // Before the inspection that would skip this year's inspection and log money
    // for work not done (stress test L1) — so only once it's inspected.
    if (def.key === "paid" && value) {
      const r = await readRow(at);
      if (cell(r, "visit") !== "Inspected" && cell(r, "report") !== "Sent") {
        return Response.json({ error: "Mark Paid after the inspection is done — setting it now would start next year's cycle and skip this year's inspection." }, { status: 409 });
      }
    }
    // Scheduling goes through writeRow so its "sent at" time is stamped/cleared too.
    if (def.key === "scheduling") await writeRow(at, { scheduling: value });
    else await writeCell(`${TAB}!${def.col}${at}`, value);
    await afterWrite(at);
    return Response.json({ ok: true, col: def.col, row: at, value });
  } catch (err) {
    if (err instanceof NoSuchRow) return Response.json({ error: err.message }, { status: 404 });
    if (err instanceof LayoutError) return Response.json({ error: err.message }, { status: 503 }); // not "try again": it won't fix itself
    return Response.json({ error: "Couldn't save just now — try again in a minute." }, { status: 502 });
  }
}
