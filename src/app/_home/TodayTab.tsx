import { type Account, type Elevator } from "@/lib/data";
import { isAmerican } from "@/lib/records";
import { Glass, List, Screen, SectionLabel, Title, TodayIcon } from "@/components/ui";
import { AutomationSilent, RosterStatus, UnitRow, useAutomationStatus, daysUntil, dueMissing, emailMissing, hasSheetPrice, humanDate, stage } from "./shared";

// The Today tab, plus the elevator row every list uses.

// Today: what needs Robert right now, what's overdue, and what's coming up.
export function TodayTab({ accounts, error, onPick }: { accounts: Account[] | null; error: string; onPick: (e: Elevator) => void }) {
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const { silentSince } = useAutomationStatus();
  if (!accounts) {
    return (
      <Screen bottomSpace>
        <Title eyebrow={today}>{hello}</Title>
        <RosterStatus error={error} />
      </Screen>
    );
  }
  const { needs, overdue, soon } = todayLists(accounts);

  return (
    <Screen bottomSpace>
      <Title eyebrow={today}>{hello}</Title>
      <AutomationSilent since={silentSince} />

      {needs.length + overdue.length === 0 && (
        <Glass pad className="mt-6 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-accent-soft text-accent-ink">
            <TodayIcon />
          </div>
          <p className="mt-3 font-semibold">All clear</p>
          <p className="mt-1 text-sm text-ink-2">
            {silentSince ? "Nothing needs you right now — but see the warning above." : "Nothing needs you right now. The automation is handling the rest."}
          </p>
        </Glass>
      )}

      {needs.length > 0 && (
        <>
          <SectionLabel>Needs you · {needs.length}</SectionLabel>
          <List>
            {needs.map(({ u, what }) => (
              <button key={u.okla + what} onClick={() => onPick(u)} className="row" aria-label={`${u.building}: ${what}`}>
                <span className="dot text-accent" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{u.building}</div>
                  <div className="mt-0.5 truncate text-sm text-ink-2">{what}</div>
                </div>
              </button>
            ))}
          </List>
        </>
      )}

      {overdue.length > 0 && (
        <>
          <SectionLabel>Overdue · {overdue.length}</SectionLabel>
          <List>
            {overdue.map((u) => (
              <UnitRow key={u.okla} u={u} onPick={onPick} showAccount />
            ))}
          </List>
        </>
      )}

      <SectionLabel>Coming up · next 30 days</SectionLabel>
      {soon.length > 0 ? (
        <List>
          {soon.map((u) => (
            <UnitRow key={u.okla} u={u} onPick={onPick} showAccount />
          ))}
        </List>
      ) : (
        <p className="px-1 text-sm text-ink-3">Nothing due in the next 30 days.</p>
      )}
    </Screen>
  );
}

// What the Today tab lists (also used for the count bubble on its tab):
// needs = things only a person can do (the same two the phone alerts cover),
// overdue = past due and not inspected yet, soon = due within 30 days.
export function todayLists(accounts: Account[]) {
  const all = accounts.flatMap((a) => a.units).filter((u) => u.active !== false);
  const needs = all.flatMap((u) => {
    const out: { u: Elevator; what: string }[] = [];
    if (stage(u, "visit") === "Booked") {
      const trip = stage(u, "tripDay");
      out.push({ u, what: daysUntil(trip) === 0 ? "You're inspecting it today" : trip ? `Booked for ${humanDate(trip)}` : "Visit booked" });
    }
    if (stage(u, "maintConfirm") === "Waiting")
      out.push({ u, what: isAmerican(u.maintCo) ? `Waiting on the safety test from ${u.maintCo}` : "Waiting on the safety test from the customer" });
    if (stage(u, "visit") === "Inspected" && stage(u, "report") !== "Sent" && !u.reportDone)
      out.push({ u, what: "The report isn't finished" });
    if (u.safetyTest === "No" && stage(u, "visit") !== "Inspected") out.push({ u, what: "No passing safety test in the last 12 months" });
    const d = daysUntil(u.due);
    if (!hasSheetPrice(u) && stage(u, "quote") !== "Sent" && d !== null && d <= 60)
      out.push({ u, what: `Price missing — the ${u.moneyPath === "Invoice only" ? "bill" : "quote"} can't go out` });
    // (The same two checks buzz the phone — see lib/push.ts.)
    if (emailMissing(u)) out.push({ u, what: "No customer email — none of the emails can go out" });
    if (dueMissing(u)) out.push({ u, what: "No due date — the yearly emails won't start" });
    return out;
  });
  const days = (u: Elevator) => daysUntil(u.due);
  // Booked visits already show under "Needs you", so they are left out of these two.
  const notDone = (u: Elevator) => !["Inspected", "Booked"].includes(stage(u, "visit"));
  const overdue = all.filter((u) => (days(u) ?? 1) < 0 && notDone(u)).sort((a, b) => days(a)! - days(b)!);
  const soon = all
    .filter((u) => {
      const d = days(u);
      return d !== null && d >= 0 && d <= 30 && notDone(u);
    })
    .sort((a, b) => days(a)! - days(b)!);
  return { needs, overdue, soon };
}
