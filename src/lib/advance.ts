import { invoiceRow, reconcileRow } from "@/lib/invoice";
import { inspectedThisCycle, logPayment } from "@/lib/payments";
import { sendProblemAlert } from "@/lib/push";
import { nextDue } from "@/lib/reportRules";
import { FIRST_ROW, cell, readRow, readRows, writeRow, type Col } from "@/lib/sheet";
import { isMasterOn, isRowPaused } from "@/lib/switches";

// After any in-app save, the server runs the next automatic step for that
// elevator itself (invoice, QuickBooks paid-check, yearly reset). It does not
// call Make and does not send Gmail — those emails stay with Make's scheduled
// run, which is only a safety net once this path is live.
//
// The same function is also the Vercel cron ticker (/api/lifecycle/tick) so
// time-based work (an unpaid bill 60 days from the next due date, a payment
// QuickBooks just cleared) still happens if nobody saved. Steps are idempotent
// and loop until a pass does nothing (capped), so one Paid save can log the
// payment and start next year's cycle in the same request.

export type AdvanceResult = { did: string[] };

// Cells the Make "New timer set" write (module 16) clears. Due is computed
// separately. Notes, the Next action formula, the link token, the on/off
// switch, last-report link, and state-form details are left alone.
const RESET_BLANK: Col[] = [
  "twoMoEmail", "quote", "po", "scheduling", "maintConfirm", "accessReminder",
  "visit", "tripDay", "report", "invoice", "followUps", "paid", "newTimer",
  "poNumber", "poFile", "invoiceId", "safetyTest", "safetyTestDate", "reportFile", "invoiceDate",
  "ftHeadsUp", "ftQuote", "ftSafety", "ftScheduling", "ftAccess",
  "schedSentAt", "bookingNudge",
];

function chicagoToday(now: Date): string {
  return now.toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "numeric", day: "numeric", year: "numeric" });
}

function addDays(now: Date, days: number): Date {
  return new Date(now.getTime() + days * 86400000);
}

function dueDateFrom(r: string[], now: Date): string | undefined {
  if (!cell(r, "due")) return undefined; // Make leaves a blank due blank
  const trip = cell(r, "tripDay");
  const start = nextDue(trip, cell(r, "cycle")) ? trip : chicagoToday(now);
  return nextDue(start, cell(r, "cycle"));
}

function parseMdyToDate(s: string): Date | null {
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function unpaidResetDue(r: string[], now: Date): boolean {
  if (cell(r, "paid") === "Paid") return false;
  if (cell(r, "invoice") !== "Sent") return false;
  if (!cell(r, "due") || !cell(r, "tripDay")) return false;
  const next = nextDue(cell(r, "tripDay"), cell(r, "cycle"));
  const when = next ? parseMdyToDate(next) : null;
  return !!when && when.getTime() < addDays(now, 60).getTime();
}

function paidResetDue(r: string[]): boolean {
  return cell(r, "paid") === "Paid" && inspectedThisCycle(r);
}

async function applyReset(row: number, r: string[], now: Date): Promise<void> {
  const due = dueDateFrom(r, now);
  const values: Partial<Record<Col, string>> = {};
  for (const c of RESET_BLANK) values[c] = "";
  if (due !== undefined) values.due = due;
  await writeRow(row, values);
}

async function selfHealSet(row: number, r: string[]): Promise<boolean> {
  if (cell(r, "newTimer") !== "Set") return false;
  // "Set" is only ever a block. Make never writes it; a stray hand-edit used
  // to freeze the yearly reset forever. Clear it and continue.
  await writeRow(row, { newTimer: "" });
  return true;
}

// Run every next step that is due for one elevator. Safe to call twice.
export async function advanceElevator(row: number, now = new Date()): Promise<AdvanceResult> {
  const did: string[] = [];
  if (!Number.isInteger(row) || row < FIRST_ROW) return { did };
  let r = await readRow(row);
  if (!cell(r, "okla")) return { did };

  if (await selfHealSet(row, r)) {
    did.push("cleared-next-year-flag");
    r = await readRow(row);
  }

  if (!(await isMasterOn()) || isRowPaused(r)) return { did };

  for (let i = 0; i < 12; i++) {
    r = await readRow(row);
    if (cell(r, "report") === "Sent" && cell(r, "invoice") !== "Sent" && cell(r, "token")) {
      const inv = await invoiceRow(row);
      if (inv.invoiced) {
        did.push("invoice");
        r = await readRow(row);
        // Never retry a successful bill — a failed write must not create a second invoice.
        if (cell(r, "invoice") !== "Sent") break;
        continue;
      }
    }
    if (cell(r, "invoice") === "Sent" && cell(r, "paid") !== "Paid") {
      const pay = await reconcileRow(row);
      if (pay.paid) {
        did.push("paid-check");
        continue;
      }
    }
    if (paidResetDue(r) || unpaidResetDue(r, now)) {
      const log = await logPayment(row);
      if (log.refused) {
        await sendProblemAlert(cell(r, "okla"), cell(r, "building"), "Paid check", log.refused).catch(() => {});
        did.push("reset-refused");
        break;
      }
      r = await readRow(row); // logPayment doesn't change the row, but stay current
      await applyReset(row, r, now);
      did.push("reset");
      continue;
    }
    break;
  }
  return { did };
}

export async function advanceAllRows(now = new Date()): Promise<{ row: number; okla: string; did: string[] }[]> {
  const rows = await readRows();
  const out: { row: number; okla: string; did: string[] }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const okla = cell(rows[i], "okla");
    if (!okla) continue;
    const row = FIRST_ROW + i;
    const { did } = await advanceElevator(row, now);
    if (did.length) out.push({ row, okla, did });
  }
  return out;
}

// Call after a successful write. Never throws — a failed advance must not undo
// or fail the save the person just made. Unit tests skip this (they call
// advanceElevator directly) so they never touch Google.
export async function afterWrite(row: number | null | undefined): Promise<AdvanceResult> {
  if (process.env.VITEST) return { did: [] };
  if (!Number.isInteger(row) || (row as number) < FIRST_ROW) return { did: [] };
  try {
    return await advanceElevator(row as number);
  } catch (err) {
    const message = err instanceof Error ? err.message : "failed";
    const r = await readRow(row as number).catch(() => [] as string[]);
    await sendProblemAlert(cell(r, "okla"), cell(r, "building"), "next step after save", message).catch(() => {});
    return { did: [] };
  }
}

export async function afterMasterOn(): Promise<void> {
  if (process.env.VITEST) return;
  try {
    await advanceAllRows();
  } catch (err) {
    const message = err instanceof Error ? err.message : "failed";
    await sendProblemAlert("", "", "next steps after turning the system on", message).catch(() => {});
  }
}
