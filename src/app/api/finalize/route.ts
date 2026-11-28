import { readFile } from "node:fs/promises";
import path from "node:path";
import { fillReport, type FinalizePayload } from "@/lib/fillForm";
import { saveReportFile } from "@/lib/google";
import { findRowByOkla, markInspected, rowToElevator, setReportFile } from "@/lib/roster";
import { missingForForm } from "@/lib/tech";
import { NoSuchRow, cell, readRow, requireElevatorRow } from "@/lib/sheet";
import { inspectionBlocked } from "@/lib/inOrder";
import { dispositionFor, reportFileName } from "@/lib/reportName";
import { certConflict, inspectionDateProblem, monthYearProblem, noCertificate, noDueDate } from "@/lib/reportRules";
import { parseIso, parseMdy, yyyy } from "@/lib/dates";

export const runtime = "nodejs";

// Turn "2026-09-07" (or already m/d/yyyy) into m/d/yyyy for the Trip day cell.
function displayDate(s: string): string {
  const p = parseIso(s);
  return p ? `${p.mo}/${p.d}/${yyyy(p.y)}` : s;
}

// POST a { elevator, report } payload. Builds the filled PDF, saves it to the
// Drive Reports folder, flips the dashboard's lifecycle cells, and returns the
// PDF (with the Drive link in a header) so the phone can open it.
export async function POST(req: Request) {
  let payload: FinalizePayload;
  try {
    payload = (await req.json()) as FinalizePayload;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!payload?.elevator || !payload?.report) {
    return Response.json({ error: "Missing elevator or report" }, { status: 400 });
  }
  // A clear message instead of a crash when something's missing (e.g. an old draft).
  const e = payload.elevator, r = payload.report;
  if (!String(e.okla ?? "").trim()) return Response.json({ error: "This report isn't tied to an elevator." }, { status: 400 });
  if (!String(r.date ?? "").trim()) return Response.json({ error: "Add the inspection date before finishing." }, { status: 400 });
  e.carried = Array.isArray(e.carried) ? e.carried : [];
  r.added = Array.isArray(r.added) ? r.added : [];
  for (const k of ["inspType", "cycle", "test1", "test5", "certIssue", "condition", "notes"] as const) r[k] = String(r[k] ?? "");
  // The same rules the report screen checks (src/lib/reportRules.ts).
  for (const [k, name] of [["test1", "One-year test"], ["test5", "Five-year test"]] as const) {
    const bad = r[k].trim() && monthYearProblem(r[k]);
    if (bad) return Response.json({ error: `${name}: ${bad}.` }, { status: 400 });
  }
  if (noCertificate(r.condition) && (r.certIssue === "Yes" || (r.tempCert && r.tempCert !== "No"))) {
    return Response.json({ error: `${r.condition} can't have a certificate — set Certificate issued to No.` }, { status: 400 });
  }
  const badDate = inspectionDateProblem(String(r.date));
  if (badDate) return Response.json({ error: `Can't finish — ${badDate}.` }, { status: 400 });
  if (certConflict(r.certIssue, r.tempCert)) {
    return Response.json({ error: "Pick either Certificate issued: Yes or a temporary certificate, not both." }, { status: 400 });
  }
  // One finish at a time per elevator on this server: a double tap, or the same
  // report finishing from two tabs, used to upload two PDFs (stress test).
  const okla = String(e.okla).trim();
  if (inFlight.has(okla)) return Response.json({ error: "This report is already being finished — give it a moment." }, { status: 409 });
  inFlight.add(okla);
  try {
    return await finish(payload);
  } finally {
    inFlight.delete(okla);
  }
}
const inFlight = new Set<string>();

async function finish(payload: FinalizePayload): Promise<Response> {
  const e = payload.elevator, r = payload.report;

  // Find the elevator's row — the one the phone sent if it still holds this
  // elevator (rows shift when the sheet is edited), otherwise by OK # — and check
  // every step before the inspection is done (src/lib/inOrder.ts), on the
  // dashboard itself, so an out-of-order report is never made or sent. Only "no
  // such elevator" counts as not found; a busy Google is a "try again", never a
  // skipped check.
  let sheetRow: number | null;
  let e2 = e;
  let dueNow = "";
  let notesNow = "";
  try {
    sheetRow = e.row
      ? await requireElevatorRow(e.row, e.okla).catch((err) => {
          if (err instanceof NoSuchRow) return null;
          throw err;
        })
      : await findRowByOkla(e.okla);
    if (!sheetRow) return Response.json({ error: `OK # ${e.okla} isn't on the dashboard, so its report can't be finished.` }, { status: 404 });
    const rw = await readRow(sheetRow);
    // Print the state form from the DASHBOARD's copy of the elevator, not the
    // phone's saved one (which can be days old, or edited): building, owner,
    // serial, permit … must match the sheet (stress test). The phone only
    // supplies this visit's findings.
    payload.elevator = e2 = rowToElevator(rw, sheetRow);
    const missing = missingForForm(e2, e2.carried);
    if (missing.length) {
      return Response.json({ error: `These details are blank on the dashboard and the state form needs them: ${missing.map((m) => m.label).join(", ")}.` }, { status: 409 });
    }
    dueNow = cell(rw, "due");
    notesNow = cell(rw, "notes");
    const why = inspectionBlocked({
      moneyPath: cell(rw, "moneyPath"),
      twoMoEmail: cell(rw, "twoMoEmail"),
      quote: cell(rw, "quote"),
      po: cell(rw, "po"),
      maintConfirm: cell(rw, "maintConfirm"),
      scheduling: cell(rw, "scheduling"),
      visit: cell(rw, "visit"),
      report: cell(rw, "report"),
    });
    if (why) return Response.json({ error: `Can't finish yet — ${why}. Every step before the inspection has to be done first.` }, { status: 409 });
  } catch {
    return Response.json({ error: "Couldn't check the dashboard just now — try again in a minute." }, { status: 502 });
  }

  const templatePath = path.join(process.cwd(), "templates", "inspection-form.pdf");
  const templateBytes = new Uint8Array(await readFile(templatePath));
  const pdf = await fillReport(templateBytes, payload);

  const { okla, account, building } = payload.elevator;
  const dateText = displayDate(payload.report.date);
  // "Lawton City: Oct 9, 2026 (TV Civic center).pdf" — see reportName.ts.
  const fileName = reportFileName(account ?? "", dateText, building ?? "", okla ?? "");

  // Next due date (Robert, 2026-10-28): none for a red-tagged or scrapped
  // elevator. One with no due date (red-tagged last time) gets one again when it
  // passes: inspection date + its cycle in years — the same date the automation
  // sets when the cycle restarts (it keeps a blank one blank).
  let due: string | undefined;
  if (noDueDate(r.condition)) due = "";
  else if (!dueNow.trim()) {
    const md = parseMdy(dateText);
    const years = /res/i.test(r.cycle) ? 1 : Math.max(1, parseInt(r.cycle, 10) || 1);
    if (md) due = `${md.mo}/${md.mo === 2 && md.d === 29 ? 28 : md.d}/${md.y + years}`; // Feb 29 → Feb 28
  }

  // Flip the dashboard cells and save the PDF to Drive independently, so one
  // failing never blocks the other or loses the finished PDF.
  let writeback = "ok";
  try {
    // The report's field notes are added to the elevator's Notes (dashboard col
    // AF, shown on its profile), dated — they're never printed on the report.
    const note = r.notes.trim() ? `${dateText}: ${r.notes.trim()}` : "";
    await markInspected(sheetRow, dateText, {
      ...(due === undefined ? {} : { due }),
      ...(note && !notesNow.includes(note) ? { notes: notesNow.trim() ? `${notesNow.trim()}\n${note}` : note } : {}),
    });
  } catch (err) {
    writeback = "failed: " + (err instanceof Error ? err.message : "unknown");
  }

  let driveLink = "";
  let drive = "ok";
  try {
    // Same name → the existing file is replaced (Drive keeps the old version), so a
    // retry or a corrected re-finish never leaves two copies of one report.
    driveLink = await saveReportFile(fileName, pdf, account);
    // Keep the report's Drive link on the row (col AO) so the file is easy to find later.
    if (driveLink) await setReportFile(sheetRow, driveLink);
  } catch (err) {
    drive = "failed: " + (err instanceof Error ? err.message : "unknown");
  }

  return new Response(Buffer.from(pdf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": dispositionFor("inline", fileName),
      "X-Drive-Link": driveLink,
      "X-Drive": drive,
      "X-Writeback": writeback,
    },
  });
}
