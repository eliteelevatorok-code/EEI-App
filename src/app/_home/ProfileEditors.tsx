import { useEffect, useState } from "react";
import { refreshRoster } from "@/lib/roster-store";
import { postJson } from "@/lib/net";
import { type Elevator, type LifecycleStage } from "@/lib/data";
import { FORM_BASICS, TECH, TECH_KEYS, type BasicKey, type TechKey } from "@/lib/tech";
import { FAST_MIN_LEAD_MS, upToQuarterHour, FAST_STEPS, fastCancelSet, fastWindow, type FastInputs, type FastStepKey, type FastTimes } from "@/lib/fasttrack";
import { isoToday } from "@/lib/dates";
import { WHERE_TO_FIND, checkSafetyDate, isAmerican, toIsoDate } from "@/lib/records";
import { fieldProblems, tripDayProblem } from "@/lib/fields";
import { TECH as TECH_DEFS } from "@/lib/tech";
import { Button, Chips, Field, Sheet, buzz } from "@/components/ui";
import { TechFields, TextRow, carriedFromForm, scrollToField } from "./NewElevator";
import { daysUntil, dueMissing, emailMissing, hasSheetPrice, humanDate, inspectWhy, stage } from "./shared";

// An elevator profile's building blocks: how each lifecycle step looks, the
// fast-track, lifecycle, safety, tech and missing-details sheets, and the
// "next steps" list.

// Lifecycle values that mean "in progress, waiting on someone" (shown as the
// breathing "now" node); any other value means the step is done.
const IN_PROGRESS = new Set(["Waiting", "Awaiting", "Booked", "Review", "No answer"]);

// How each Customer lifecycle step looks (Robert, 2026-10-15: "nothing should be
// green if not all of the things before it are green"), top to bottom:
//   tl-done  green check — done (or doesn't apply to this elevator: "Not needed")
//   tl-now   green ring  — started, waiting on someone (Waiting, Booked, …)
//   tl-todo  gray        — not done yet, or anything after a step that isn't
//                          done (only possible by hand — Calendly bookings can't
//                          land out of order, see src/lib/booking.ts)
// "Invoice only" elevators have no quote or PO steps at all (they're hidden; see
// the "Quote and PO first" switch on the elevator page). Steps that don't apply
// count as done: the access
// reminder once the visit is inspected without one; payment reminders once paid
// (they're only ever needed when a bill is late, so they never hold others back).
type StepLook = { look: "tl-done" | "tl-now" | "tl-todo"; note: string };
export function lifecycleLooks(e: Elevator): Map<string, StepLook> {
  const invoiceOnly = e.moneyPath === "Invoice only";
  const inspected = stage(e, "visit") === "Inspected";
  const paid = stage(e, "paid") === "Paid";
  const notNeeded = (key: string) => (key === "accessReminder" && inspected) || (key === "followUps" && paid);
  const optional = (key: string) => key === "followUps" || key === "newTimer";
  const out = new Map<string, StepLook>();
  let gap = false;
  for (const s of e.lifecycle) {
    if (invoiceOnly && (s.key === "quote" || s.key === "po")) continue; // not shown
    // The quote went out and the customer hasn't sent a PO yet: waiting on them.
    // The PO is out of our hands, so it doesn't hold up the steps after it.
    if (s.key === "po" && (!s.value || s.value === "Awaiting") && !invoiceOnly && stage(e, "quote") === "Sent") {
      out.set(s.key, { look: gap ? "tl-todo" : "tl-now", note: gap ? "" : "Waiting for PO" });
      continue;
    }
    if (!s.value) {
      if (notNeeded(s.key)) out.set(s.key, { look: gap ? "tl-todo" : "tl-done", note: gap ? "" : "Not needed" });
      else {
        out.set(s.key, { look: "tl-todo", note: "" });
        if (!optional(s.key)) gap = true;
      }
      continue;
    }
    if (gap) out.set(s.key, { look: "tl-todo", note: s.value });
    else out.set(s.key, { look: IN_PROGRESS.has(s.value) ? "tl-now" : "tl-done", note: s.value });
  }
  return out;
}

// Tap a lifecycle step → a sheet to change it; saving asks once more in the same sheet.
// FAST TRACK, per step: each automatic pre-visit step can get its own date and
// time (from that step's sheet, or "Access fast track" for the next one). Save →
// "Are you sure?" → saved. Each time must be at least an hour from now and an
// hour after the step before it (src/lib/fasttrack.ts).
const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const localTime = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
// "Wed, Oct 21" — Calendly bookings are whole days.
export const whenText = (iso: string | number) =>
  new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const fastInputs = (e: Elevator): FastInputs => ({
  email: e.email ?? "",
  price: e.price ?? "",
  moneyPath: e.moneyPath ?? "",
  twoMoEmail: stage(e, "twoMoEmail"),
  quote: stage(e, "quote"),
  po: stage(e, "po"),
  maintConfirm: stage(e, "maintConfirm"),
  scheduling: stage(e, "scheduling"),
  accessReminder: stage(e, "accessReminder"),
  visit: stage(e, "visit"),
  tripDay: stage(e, "tripDay"),
});

// "Now", refreshed every half minute, so time limits stay true while a sheet is open.
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function FastTrackSheet({
  elevator: e,
  step,
  onClose,
  onSaved,
}: {
  elevator: Elevator;
  step: FastStepKey;
  onClose: () => void;
  onSaved: (fastTrack: FastTimes) => void;
}) {
  const times = e.fastTrack ?? {};
  const current = times[step];
  const now = useNow();
  // The allowed range, ignoring this step's own old time.
  const win = fastWindow(fastInputs(e), { ...times, [step]: undefined }, step, now);
  // Default: the time already set, or the first quarter hour the rules allow
  // (the automation checks every quarter hour, any time of day).
  const [start] = useState(() =>
    new Date(upToQuarterHour(current ? new Date(current).getTime() : "min" in win ? win.min : Date.now() + FAST_MIN_LEAD_MS)),
  );
  const [date, setDate] = useState(localDate(start));
  const [time, setTime] = useState(localTime(start));
  const [mode, setMode] = useState<"edit" | "confirm" | "cancel">("edit");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const when = new Date(`${date}T${time}`);
  const ms = when.getTime();
  const problem =
    "none" in win
      ? win.none
      : Number.isNaN(ms)
        ? "Pick a date and time."
        : ms < win.min - 60_000
          ? `Pick ${whenText(win.min)} or later.`
          : ms > win.max
            ? `Pick ${whenText(win.max)} or earlier.`
            : "";
  // Cancelling also clears the steps after this one (they'd only wait on it).
  const alsoCleared = fastCancelSet(times, step).filter((k) => k !== step);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setErr("");
    try {
      const d = await postJson<{ fastTrack?: FastTimes }>("/api/fasttrack", { row: e.row, okla: e.okla, step, ...body });
      if (!d.fastTrack) throw new Error("The fast track didn't save — try again.");
      buzz();
      onSaved(d.fastTrack);
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Save failed");
      setMode("edit");
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Button variant="secondary" full onClick={() => setMode("edit")} disabled={busy}>
      Back
    </Button>
  );
  return (
    <Sheet onClose={busy ? () => {} : onClose}>
      {mode === "confirm" ? (
        <>
          <h3 className="text-[21px] font-bold tracking-tight">Are you sure?</h3>
          <p className="mt-1.5 text-[15px] text-ink-2">
            Send {FAST_STEPS[step].what} for <span className="font-semibold text-ink">{e.building}</span> at the first
            automatic check after <span className="font-semibold text-ink">{whenText(ms)}</span>?
          </p>
          <div className="mt-6 flex flex-col gap-2.5">
            <Button full onClick={() => send({ at: when.toISOString() })} disabled={busy}>
              {busy ? "Saving…" : "Yes, save"}
            </Button>
            {back}
          </div>
        </>
      ) : mode === "cancel" ? (
        <>
          <h3 className="text-[21px] font-bold tracking-tight">Are you sure?</h3>
          <p className="mt-1.5 text-[15px] text-ink-2">
            Cancel the fast track for the {FAST_STEPS[step].label.toLowerCase()}
            {alsoCleared.length > 0 && (
              <> and the steps after it ({alsoCleared.map((k) => FAST_STEPS[k].label.toLowerCase()).join(", ")})</>
            )}
            ? {alsoCleared.length > 0 ? "They go back" : "It goes back"} to normal timing.
          </p>
          <div className="mt-6 flex flex-col gap-2.5">
            <Button full onClick={() => send({ cancel: true })} disabled={busy}>
              {busy ? "Cancelling…" : "Yes, cancel it"}
            </Button>
            {back}
          </div>
        </>
      ) : (
        <>
          <h3 className="text-[21px] font-bold tracking-tight">Fast track: {FAST_STEPS[step].label}</h3>
          <p className="mb-4 mt-1 text-sm text-ink-3">
            {current ? (
              <>
                Set for <span className="font-semibold text-ink">{whenText(current)}</span>.{" "}
              </>
            ) : null}
            Sends {FAST_STEPS[step].what} early, at the time you pick — any time of day, on the quarter hour (the
            automation checks at :00, :15, :30 and :45). Each step needs at least an hour after the one before it.
          </p>
          {"none" in win ? (
            <p className="text-sm font-semibold text-danger">{win.none}</p>
          ) : (
            <>
              <div className="flex gap-2.5">
                <input type="date" className="input flex-1" value={date} min={localDate(new Date(win.min))} onChange={(ev) => setDate(ev.target.value)} />
                <select className="input flex-1" aria-label="Hour" value={time.slice(0, 2)} onChange={(ev) => setTime(ev.target.value + time.slice(2))}>
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={String(h).padStart(2, "0")}>
                      {h % 12 || 12} {h < 12 ? "AM" : "PM"}
                    </option>
                  ))}
                </select>
                <select className="input w-24" aria-label="Minute" value={time.slice(3, 5)} onChange={(ev) => setTime(time.slice(0, 3) + ev.target.value)}>
                  {["00", "15", "30", "45"].map((m) => (
                    <option key={m} value={m}>
                      :{m}
                    </option>
                  ))}
                </select>
              </div>
              {problem && <p className="mt-2 text-sm font-semibold text-danger">{problem}</p>}
            </>
          )}
          {err && <p className="mt-2 text-sm font-semibold text-danger">{err}</p>}
          <div className="mt-5 flex flex-col gap-2.5">
            {!("none" in win) && (
              <Button full onClick={() => setMode("confirm")} disabled={!!problem}>
                Save
              </Button>
            )}
            {current && (
              <Button variant="secondary" full onClick={() => setMode("cancel")}>
                Cancel the fast track
              </Button>
            )}
            <Button variant="secondary" full onClick={onClose}>
              Close
            </Button>
          </div>
        </>
      )}
    </Sheet>
  );
}

export function LifecycleEditor({
  stage,
  row,
  okla,
  recordingInspection = false,
  fastAt,
  fastNote,
  onFastTrack,
  onClose,
  onSaved,
}: {
  stage: LifecycleStage;
  row?: number;
  okla: string; // sent with the row so the server can check it's still the same elevator
  recordingInspection?: boolean; // Visit is already Inspected (a past trip day is allowed)
  fastAt?: string; // this step's fast-track time, if set
  fastNote?: string; // why this step can't be fast-tracked yet
  onFastTrack?: () => void; // this step can be fast-tracked → opens the fast-track sheet
  onClose: () => void;
  onSaved: (value: string) => void;
}) {
  const [choice, setChoice] = useState(stage.value);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const changed = choice !== stage.value;
  const show = (v: string) => (v ? `“${v}”` : "blank");

  async function save() {
    if (row == null) {
      setErr("This elevator has no saved row yet — can't write.");
      setConfirm(false);
      return;
    }
    if (stage.date && stage.key === "tripDay" && choice) {
      const past = tripDayProblem(choice, recordingInspection);
      if (past) {
        setErr(past);
        setConfirm(false);
        setBusy(false);
        return;
      }
    }
    setBusy(true);
    setErr("");
    try {
      // from: what this screen showed — refused if another tab changed it meanwhile.
      await postJson("/api/lifecycle", { row, okla, col: stage.col, value: choice, from: stage.value });
      buzz();
      onSaved(choice);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet onClose={busy ? () => {} : onClose}>
      {confirm ? (
        <>
          <h3 className="text-[21px] font-bold tracking-tight">Are you sure?</h3>
          <p className="mt-1.5 text-[15px] text-ink-2">
            {stage.key === "tripDay" && recordingInspection && tripDayProblem(choice, false)
              ? <>Record <span className="font-semibold text-ink">{show(choice)}</span> as the day this inspection already happened?</>
              : <>Set <span className="font-semibold text-ink">{stage.label}</span> to{" "}
            <span className="font-semibold text-ink">{show(choice)}</span> on the live dashboard?</>}
          </p>
          <div className="mt-6 flex flex-col gap-2.5">
            <Button full onClick={save} disabled={busy}>
              {busy ? "Saving…" : "Yes, save"}
            </Button>
            <Button variant="secondary" full onClick={() => { if (!busy) setConfirm(false); }}>
              Back
            </Button>
          </div>
        </>
      ) : (
        <>
          <h3 className="text-[21px] font-bold tracking-tight">{stage.label}</h3>
          <p className="mb-4 mt-1 text-sm text-ink-3">Now: {show(stage.value)}</p>
          {stage.date ? (
            // A real date picker (saved the dashboard's way, M/D/YYYY) — typed text like "next tuesday" can't get in.
            <>
            <input
              type="date"
              className="input"
              value={toIsoDate(choice)}
              onChange={(ev) => {
                const v = ev.target.value;
                setChoice(v ? `${+v.slice(5, 7)}/${+v.slice(8, 10)}/${v.slice(0, 4)}` : "");
                setErr("");
              }}
            />
            {stage.key === "tripDay" && (
              <p className="mt-2 text-sm text-ink-3">
                {recordingInspection
                  ? "A past date is allowed here to record the day this inspection already happened."
                  : "Pick today or a future day. A past date is only for recording an inspection that already happened."}
              </p>
            )}
            </>
          ) : (stage.options.length > 0 || stage.value) ? (
            <>
              <Chips
                options={stage.options.includes(stage.value) || !stage.value ? stage.options : [stage.value, ...stage.options]}
                value={choice}
                onChange={setChoice}
              />
              {stage.key === "visit" && stage.value === "Inspected" && (
                <p className="mt-2 text-sm text-ink-3">
                  Inspected is set when a report is finished. Choose Booked only if you need to put this visit back on the calendar.
                </p>
              )}
            </>
          ) : (
            <input className="input" placeholder="Type a value" value={choice} onChange={(e) => setChoice(e.target.value)} />
          )}
          <Button variant="quiet" onClick={() => setChoice("")} className="mt-3 text-sm">
            Clear this step
          </Button>
          {err && <p className="mt-2 text-sm font-semibold text-danger">{err}</p>}
          <div className="mt-5 flex flex-col gap-2.5">
            <Button full onClick={() => setConfirm(true)} disabled={!changed}>
              Save
            </Button>
            <Button variant="secondary" full onClick={onClose}>
              Cancel
            </Button>
          </div>
          {!onFastTrack && fastNote && <p className="mt-7 text-sm text-ink-3">Fast track: {fastNote}</p>}
          {onFastTrack && (
            <div className="mt-7">
              <p className="text-sm text-ink-3">
                {fastAt ? (
                  <>
                    Fast track set: goes at the first check after{" "}
                    <span className="font-semibold text-ink">{whenText(fastAt)}</span>.
                  </>
                ) : (
                  "Send this step early, at a date and time you pick."
                )}
              </p>
              <Button variant="secondary" full onClick={onFastTrack} className="mt-2.5">
                {fastAt ? "Change fast track" : "Fast track this step"}
              </Button>
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

// The "Next step" cards at the top of a profile — the same situations the phone
// alerts are about, each with the button that deals with it. Most urgent first.
type NextStep = {
  title: string;
  text: string;
  actions: { label: string; href?: string; onClick?: () => void }[];
  startsReport?: boolean;
};
export function nextSteps(
  e: Elevator,
  onStartReport: () => void,
  onEnterSafety: () => void,
  onEditDetails?: () => void,
): NextStep[] {
  const out: NextStep[] = [];
  const visit = stage(e, "visit");
  // Only steps reached in order (everything before them done) get a card — a
  // value set out of order means nothing until the steps before it are done.
  const looks = lifecycleLooks(e);
  const reached = (key: string) => looks.get(key)?.look !== "tl-todo";
  const canInspect = inspectWhy(e) === null;
  const trip = stage(e, "tripDay");
  const phoneCall = (label: string, phone?: string) => (phone ? [{ label, href: `tel:${phone}` }] : []);
  const mail = (label: string, email?: string, subject?: string) =>
    email ? [{ label, href: `mailto:${email}${subject ? `?subject=${encodeURIComponent(subject)}` : ""}` }] : [];

  if (visit === "Booked" && canInspect) {
    const today = daysUntil(trip) === 0;
    out.push({
      title: today ? "You're inspecting this today" : trip ? `Booked for ${humanDate(trip)}` : "A visit is booked",
      text: today ? "When you get there, start the report." : "Everything's set. Start the report when you're on site.",
      actions: [{ label: "Start inspection", onClick: onStartReport }],
      startsReport: true,
    });
  }
  if (stage(e, "maintConfirm") === "Waiting" && reached("maintConfirm")) {
    // American Elevator is asked directly; for anyone else we asked the customer.
    const american = isAmerican(e.maintCo);
    const who = american ? e.maintCo || "American Elevator" : e.contact || "The customer";
    const phone = american ? e.maintPhone : e.phone;
    const email = american ? e.maintEmail : e.email;
    out.push({
      title: "Still waiting on the safety test",
      text: `${who} hasn't told us yet whether it had a passing safety test in the last 12 months. If you get the answer by phone, enter it here.`,
      actions: [
        { label: "Enter answer", onClick: onEnterSafety },
        ...phoneCall(american ? "Call them" : "Call customer", phone),
        ...mail(american ? "Email them" : "Email customer", email, `Safety test for ${e.building}`),
      ],
    });
  }
  if (visit === "Inspected" && canInspect) {
    out.push(
      e.reportDone
        ? {
            title: "Report is on its way",
            text: "The finished report goes to the customer and the state at the next automatic check (every hour, 7am–6pm).",
            actions: [],
          }
        : {
            title: "The report isn't finished",
            text: "The visit is marked done, but no report has been finished for it — so nothing can be sent to the customer or the state yet.",
            actions: [{ label: "Finish report", onClick: onStartReport }],
            startsReport: true,
          },
    );
  }
  if (e.safetyTest === "No" && visit !== "Inspected" && reached("maintConfirm")) {
    const american = isAmerican(e.maintCo);
    out.push({
      title: "No passing safety test",
      text: "The answer was No — it hasn't passed a safety test in the last 12 months. Decide with the customer or maintenance company what happens before the inspection.",
      actions: [
        ...phoneCall("Call customer", e.phone),
        ...phoneCall(american ? "Call American" : "Call maintenance", e.maintPhone),
      ],
    });
  }
  if (!hasSheetPrice(e) && stage(e, "quote") !== "Sent" && (daysUntil(e.due) ?? 999) <= 60) {
    out.push({
      title: "Price missing",
      text: `There's no price on this elevator, so the ${e.moneyPath === "Invoice only" ? "bill" : "quote"} can't go out. Add it under Edit details.`,
      actions: onEditDetails ? [{ label: "Edit details", onClick: onEditDetails }] : [],
    });
  }
  if (emailMissing(e)) {
    out.push({
      title: "Customer email missing",
      text: "Every step (heads-up, quote, scheduling, report, bill) is an email, so nothing can go out until there's an email. Add it under Edit details.",
      actions: [
        ...(onEditDetails ? [{ label: "Edit details", onClick: onEditDetails }] : []),
        ...phoneCall("Call customer", e.phone),
      ],
    });
  }
  if (dueMissing(e)) {
    out.push({
      title: "Due date missing",
      text: "With no due date the yearly emails never start. Add it under Edit details.",
      actions: onEditDetails ? [{ label: "Edit details", onClick: onEditDetails }] : [],
    });
  }
  const d = daysUntil(e.due);
  if (d !== null && d < 0 && visit !== "Booked" && visit !== "Inspected") {
    out.push({
      title: "Past due",
      text: `It was due ${humanDate(e.due)} and no visit is booked yet.`,
      actions: [...phoneCall("Call customer", e.phone), ...mail("Email customer", e.email, `Scheduling the inspection at ${e.building}`)],
    });
  }
  if (stage(e, "invoice") === "Sent" && stage(e, "paid") !== "Paid" && reached("invoice")) {
    const reminder = stage(e, "followUps");
    out.push({
      title: "Waiting on payment",
      text: `The ${e.price || "invoice"} bill is out${reminder ? ` and reminder ${reminder.replace(" sent", "")} has gone out` : ""}. Nothing to do unless it drags on.`,
      actions: phoneCall("Call customer", e.phone),
    });
  }
  return out;
}

// Enter the safety-test answer by hand — for when April or Robert gets it on a
// phone call instead of through the emailed form. Same two questions as the form.
export function SafetyEditor({ elevator, onClose, onSaved }: { elevator: Elevator; onClose: () => void; onSaved: (e: Elevator) => void }) {
  const [answer, setAnswer] = useState<string>(elevator.safetyTest ?? "");
  const [date, setDate] = useState(toIsoDate(elevator.safetyTestDate));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    if (answer !== "Yes" && answer !== "No") return setErr("Choose Yes or No.");
    if (answer === "Yes" && !date) return setErr("Enter the date of the safety test.");
    // A typed year can run past 4 digits in some date boxes — the same check the server makes.
    if (answer === "Yes" && checkSafetyDate(date)) return setErr(checkSafetyDate(date));
    if (elevator.row == null) return setErr("This elevator has no saved row yet.");
    setBusy(true);
    setErr("");
    try {
      await postJson("/api/records", { row: elevator.row, okla: elevator.okla, result: answer, date });
      buzz();
      // Show the answer everywhere right away (and move the records step on) —
      // including the report's "one-year test" box, which is filled from it.
      const [y, m, day] = date.split("-");
      const yes = answer === "Yes" && !!y;
      onSaved({
        ...elevator,
        safetyTest: answer as "Yes" | "No",
        safetyTestDate: yes ? `${+m}/${+day}/${y}` : "",
        lastYear: { ...elevator.lastYear, date: yes ? date : "", test1: yes ? `${m}/${y}` : "", certIssue: answer === "No" ? "No" : "Yes" },
        lifecycle: elevator.lifecycle.map((s) => (s.key === "maintConfirm" ? { ...s, value: "Answered" } : s)),
      });
      void refreshRoster();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
      setBusy(false);
    }
  }

  return (
    <Sheet onClose={busy ? () => {} : onClose}>
      <h3 className="text-[21px] font-bold tracking-tight">Safety test</h3>
      <p className="mt-1 text-sm text-ink-3">{elevator.building} · entered by hand</p>
      <div className="mt-5">
        <Field label="Has it had a passing safety test in the last 12 months?">
          <Chips options={["Yes", "No"]} value={answer} onChange={setAnswer} />
        </Field>
        {answer !== "No" && (
          <Field label="What date was that safety test?">
            <input type="date" className="input" value={date} max={isoToday()} onChange={(e) => setDate(e.target.value)} />
          </Field>
        )}
      </div>
      <p className="mt-1 text-sm text-ink-3">{WHERE_TO_FIND}</p>
      {err && <p className="mt-3 text-sm font-semibold text-danger">{err}</p>}
      <div className="mt-5 flex flex-col gap-2.5">
        <Button full onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save answer"}
        </Button>
        <Button variant="secondary" full onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Sheet>
  );
}

// Edit the state-form details (profile → "For the state form"). Saved to the
// dashboard, so every report — this year and every year after — has them.
export function TechEditor({ elevator, onClose, onSaved }: { elevator: Elevator; onClose: () => void; onSaved: (e: Elevator) => void }) {
  const start = Object.fromEntries(TECH.map((t) => [t.key, elevator.carried.find((c) => c.label === t.label)?.value ?? ""])) as Record<TechKey, string>;
  const [v, setV] = useState(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});

  async function save() {
    if (elevator.row == null) return setErr("This elevator has no saved row yet.");
    const problems = fieldProblems(v);
    for (const d of TECH_DEFS.filter((x) => x.need === "always")) {
      if (!v[d.key].trim()) problems[d.key] = `${d.label} is needed`;
    }
    if (Object.keys(problems).length) {
      setFieldErr(problems);
      setErr(Object.values(problems)[0]);
      scrollToField(`field-${Object.keys(problems)[0]}`);
      return;
    }
    const changed = Object.fromEntries(TECH_KEYS.filter((k) => v[k] !== start[k]).map((k) => [k, v[k]]));
    if (!Object.keys(changed).length) return onClose();
    setBusy(true);
    setErr("");
    setFieldErr({});
    try {
      const from = Object.fromEntries(Object.keys(changed).map((k) => [k, start[k as TechKey]]));
      await postJson("/api/details", { row: elevator.row, okla: elevator.okla, values: changed, from });
      buzz();
      onSaved({ ...elevator, carried: carriedFromForm(v) });
      void refreshRoster();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
      setBusy(false);
    }
  }

  return (
    <Sheet onClose={busy ? () => {} : onClose}>
      <h3 className="text-[21px] font-bold tracking-tight">For the state form</h3>
      <p className="mt-1 text-sm text-ink-3">{elevator.building} · printed on every report</p>
      <div className="mt-5">
        <TechFields values={v} errors={fieldErr} onChange={(k, val) => { setV((p) => ({ ...p, [k]: val })); setFieldErr((p) => { if (!p[k]) return p; const n = { ...p }; delete n[k]; return n; }); }} />
      </div>
      {err && <p className="mt-3 text-sm font-semibold text-danger">{err}</p>}
      <div className="mt-5 flex flex-col gap-2.5">
        <Button full onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button variant="secondary" full onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Sheet>
  );
}

// The report screen's "Fill them in": only the details the state form still
// needs (customer basics and/or saved details), saved to the dashboard.
export function MissingDetailsSheet({
  elevator,
  need,
  onClose,
  onSaved,
}: {
  elevator: Elevator;
  need: (TechKey | BasicKey)[];
  onClose: () => void;
  onSaved: (e: Elevator) => void;
}) {
  const basics = FORM_BASICS.filter((b) => need.includes(b.key));
  const techOnly = TECH.filter((t) => need.includes(t.key)).map((t) => t.key);
  const [b, setB] = useState<Record<BasicKey, string>>({ contact: "", phone: "", email: "", city: "" });
  const [v, setV] = useState(
    () => Object.fromEntries(TECH.map((t) => [t.key, elevator.carried.find((c) => c.label === t.label)?.value ?? ""])) as Record<TechKey, string>,
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    if (elevator.row == null) return setErr("This elevator has no saved row yet.");
    const values: Record<string, string> = {};
    for (const x of basics) if (b[x.key].trim()) values[x.key] = b[x.key].trim();
    for (const k of techOnly) if (v[k].trim()) values[k] = v[k].trim();
    if (!Object.keys(values).length) return onClose();
    const problems = fieldProblems(values);
    if (Object.keys(problems).length) {
      setErr(Object.values(problems)[0]);
      scrollToField(`field-${Object.keys(problems)[0]}`);
      return;
    }
    setBusy(true);
    setErr("");
    try {
      await postJson("/api/details", { row: elevator.row, okla: elevator.okla, values });
      buzz();
      const next: Elevator = { ...elevator, carried: carriedFromForm(Object.fromEntries(TECH_KEYS.map((k) => [k, v[k].trim()])) as Record<TechKey, string>) };
      for (const x of basics) if (b[x.key].trim()) next[x.key] = b[x.key].trim();
      onSaved(next);
      void refreshRoster();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
      setBusy(false);
    }
  }

  return (
    <Sheet onClose={busy ? () => {} : onClose}>
      <h3 className="text-[21px] font-bold tracking-tight">Still blank for the state form</h3>
      <p className="mt-1 text-sm text-ink-3">{elevator.building} · saved with the elevator for every report</p>
      <div className="mt-5">
        {basics.map((x) => (
          <TextRow
            key={x.key}
            label={x.label}
            type={x.key === "email" ? "email" : x.key === "phone" ? "tel" : "text"}
            value={b[x.key]}
            onChange={(val) => setB((p) => ({ ...p, [x.key]: val }))}
          />
        ))}
        <TechFields values={v} only={techOnly} onChange={(k, val) => setV((p) => ({ ...p, [k]: val }))} />
      </div>
      {err && <p className="mt-3 text-sm font-semibold text-danger">{err}</p>}
      <div className="mt-5 flex flex-col gap-2.5">
        <Button full onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button variant="secondary" full onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Sheet>
  );
}

// Edit contact, maintenance, billing, location, due date, notes and PO # —
// the fields people used to have to change on the dashboard sheet.
const TYPES = [
  "Elevator (Traction)",
  "Elevator (Hydraulic)",
  "Escalator",
  "Moving Walk",
  "Wheelchair/Platform Lift",
];
const MONEY_PATHS = ["Quote to PO to invoice", "Invoice only"];
const CYCLE_CHIPS = ["1 yr", "2 yr", "3 yr", "Res"];

export function DetailsEditor({ elevator, onClose, onSaved }: { elevator: Elevator; onClose: () => void; onSaved: (e: Elevator) => void }) {
  const start = {
    account: elevator.account ?? "",
    contact: elevator.contact ?? "",
    phone: elevator.phone ?? "",
    email: elevator.email ?? "",
    maintCo: elevator.maintCo ?? "",
    maintContact: elevator.maintContact ?? "",
    maintEmail: elevator.maintEmail ?? "",
    maintPhone: elevator.maintPhone ?? "",
    city: elevator.city ?? "",
    area: elevator.area ?? "",
    type: elevator.type ?? "",
    floors: elevator.floors ? String(elevator.floors) : "",
    cycle: /res/i.test(elevator.cycle) ? "Res" : elevator.cycle ? `${elevator.cycle} yr`.replace(/ yr yr$/, " yr") : "",
    price: elevator.price ?? "",
    moneyPath: elevator.moneyPath ?? "",
    due: elevator.due ?? "",
    notes: elevator.notes ?? "",
    poNumber: elevator.poNumber ?? "",
  };
  const [v, setV] = useState(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const set = (k: keyof typeof start, val: string) => {
    setV((p) => ({ ...p, [k]: val }));
    setFieldErr((p) => {
      if (!p[k]) return p;
      const n = { ...p };
      delete n[k];
      return n;
    });
  };

  async function save() {
    if (elevator.row == null) return setErr("This elevator has no saved row yet.");
    const problems = fieldProblems(v);
    if (Object.keys(problems).length) {
      setFieldErr(problems);
      setErr(Object.values(problems)[0]);
      scrollToField(`field-${Object.keys(problems)[0]}`);
      return;
    }
    const values = Object.fromEntries(
      (Object.keys(v) as (keyof typeof start)[]).filter((k) => v[k] !== start[k]).map((k) => [k, v[k]]),
    );
    if (!Object.keys(values).length) return onClose();
    setBusy(true);
    setErr("");
    setFieldErr({});
    try {
      const from = Object.fromEntries(Object.keys(values).map((k) => [k, start[k as keyof typeof start]]));
      await postJson("/api/elevators/update", { row: elevator.row, okla: elevator.okla, values, from });
      buzz();
      const floors = parseInt(v.floors, 10) || 0;
      const cycleNum = /res/i.test(v.cycle) ? "Res" : (v.cycle.match(/\d/)?.[0] ?? elevator.cycle);
      onSaved({
        ...elevator,
        account: v.account,
        contact: v.contact,
        phone: v.phone,
        email: v.email,
        maintCo: v.maintCo,
        maintContact: v.maintContact,
        maintEmail: v.maintEmail,
        maintPhone: v.maintPhone,
        city: v.city,
        area: v.area,
        type: v.type,
        floors,
        cycle: cycleNum,
        price: v.price,
        moneyPath: v.moneyPath,
        due: v.due,
        notes: v.notes,
        poNumber: v.poNumber,
      });
      void refreshRoster();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
      setBusy(false);
    }
  }

  return (
    <Sheet onClose={onClose}>
      <h3 className="text-[21px] font-bold tracking-tight">Edit details</h3>
      <p className="mt-1 text-sm text-ink-3">{elevator.building} · saved on the dashboard</p>
      <div className="mt-5">
        <p className="mb-3 text-sm font-medium text-ink-2">Customer</p>
        <TextRow id="field-account" label="Account" value={v.account} error={fieldErr.account} onChange={(x) => set("account", x)} />
        <TextRow id="field-contact" label="Contact name" value={v.contact} error={fieldErr.contact} onChange={(x) => set("contact", x)} />
        <TextRow id="field-phone" label="Phone" value={v.phone} error={fieldErr.phone} type="tel" onChange={(x) => set("phone", x)} />
        <TextRow id="field-email" label="Email" value={v.email} error={fieldErr.email} type="email" onChange={(x) => set("email", x)} />
        <p className="mb-3 mt-5 text-sm font-medium text-ink-2">Maintenance company</p>
        <TextRow id="field-maintCo" label="Company" value={v.maintCo} error={fieldErr.maintCo} onChange={(x) => set("maintCo", x)} />
        <TextRow id="field-maintContact" label="Contact" value={v.maintContact} error={fieldErr.maintContact} onChange={(x) => set("maintContact", x)} />
        <TextRow id="field-maintPhone" label="Phone" value={v.maintPhone} error={fieldErr.maintPhone} type="tel" onChange={(x) => set("maintPhone", x)} />
        <TextRow id="field-maintEmail" label="Email" value={v.maintEmail} error={fieldErr.maintEmail} type="email" onChange={(x) => set("maintEmail", x)} />
        <p className="mb-3 mt-5 text-sm font-medium text-ink-2">Location and type</p>
        <TextRow id="field-city" label="City" value={v.city} error={fieldErr.city} onChange={(x) => set("city", x)} />
        <TextRow id="field-area" label="Area" value={v.area} error={fieldErr.area} onChange={(x) => set("area", x)} />
        <Field label="Type" error={fieldErr.type} id="field-type">
          <Chips options={TYPES} value={v.type} onChange={(x) => set("type", x)} />
        </Field>
        <TextRow id="field-floors" label="Floors" value={v.floors} error={fieldErr.floors} type="number" onChange={(x) => set("floors", x)} />
        <p className="mb-3 mt-5 text-sm font-medium text-ink-2">Billing and due date</p>
        <Field label="Inspection cycle" error={fieldErr.cycle} id="field-cycle">
          <Chips options={CYCLE_CHIPS} value={v.cycle} onChange={(x) => set("cycle", x)} />
        </Field>
        <TextRow id="field-price" label="Price" value={v.price} error={fieldErr.price} onChange={(x) => set("price", x)} />
        <Field label="Money path" error={fieldErr.moneyPath} id="field-moneyPath">
          <Chips options={MONEY_PATHS} value={v.moneyPath} onChange={(x) => set("moneyPath", x)} />
        </Field>
        <Field label="Due date" error={fieldErr.due} id="field-due">
          <input
            type="date"
            className={"input" + (fieldErr.due ? " ring-2 ring-danger" : "")}
            value={toIsoDate(v.due)}
            onChange={(e) => {
              const x = e.target.value;
              set("due", x ? `${+x.slice(5, 7)}/${+x.slice(8, 10)}/${x.slice(0, 4)}` : "");
            }}
          />
        </Field>
        <TextRow id="field-poNumber" label="PO #" value={v.poNumber} error={fieldErr.poNumber} onChange={(x) => set("poNumber", x)} />
        <Field label="Notes" error={fieldErr.notes} id="field-notes">
          <textarea className="input min-h-24" value={v.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
      </div>
      {err && <p className="mt-3 text-sm font-semibold text-danger">{err}</p>}
      <div className="mt-5 flex flex-col gap-2.5">
        <Button full onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button variant="secondary" full onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Sheet>
  );
}
