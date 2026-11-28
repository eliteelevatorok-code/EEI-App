import { useEffect, useState, useSyncExternalStore } from "react";
import { getRoster, getServerRoster, refreshRoster, subscribeRoster } from "@/lib/roster-store";
import { type AddedViolation, type Elevator } from "@/lib/data";
import { computePrice } from "@/lib/pricing";
import { inspectionBlocked } from "@/lib/inOrder";
import { parseDate } from "@/lib/dates";
import { call } from "@/lib/net";
import { Button, DueDot, Glass } from "@/components/ui";

// Pieces shared by the home screen's tabs and screens: the elevator list, small
// elevator helpers, due-date math and the saved report draft.

// The four places in the tab bar, and the screens opened on top of them.
export type Tab = "today" | "elevators" | "money" | "settings";
export type Stage = "tabs" | "profile" | "report" | "new";

// The elevator list, shared by every tab: shown instantly from the phone's saved
// copy, refreshed from the dashboard when the app opens or comes back to front.
export function useRoster() {
  const roster = useSyncExternalStore(subscribeRoster, getRoster, getServerRoster);
  useEffect(() => {
    void refreshRoster();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshRoster();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  return roster;
}

// One lifecycle cell's value on an elevator (e.g. stage(e, "visit") → "Booked").
export const stage = (e: Elevator, key: string) => e.lifecycle.find((s) => s.key === key)?.value ?? "";
// Why this elevator's inspection can't start yet (a step before it isn't done), or null.
export const inspectWhy = (e: Elevator) =>
  inspectionBlocked({
    moneyPath: e.moneyPath,
    twoMoEmail: stage(e, "twoMoEmail"),
    quote: stage(e, "quote"),
    po: stage(e, "po"),
    maintConfirm: stage(e, "maintConfirm"),
    scheduling: stage(e, "scheduling"),
    visit: stage(e, "visit"),
    report: stage(e, "report"),
  });

// "$1,175.50" → 1175.5; falls back to the rate card when the cell is empty.
export function priceOf(e: Elevator): number {
  const n = Number((e.price ?? "").replace(/[^0-9.]/g, ""));
  return n > 0 ? n : (computePrice(e.type, e.floors) ?? 0);
}
// The price actually on the dashboard (what the quote email and invoice use) — no rate-card fallback.
export const hasSheetPrice = (e: Elevator) => Number((e.price ?? "").replace(/[^0-9.]/g, "")) > 0;
// Gaps that would stop the automation without a word (logic audit, 2026-10-28;
// the phone alerts use the same rules — lib/push.ts):
// no customer email once it's inside the 60-day window (every step is an email)…
export const emailMissing = (e: Elevator) =>
  !e.email?.trim() && e.lifecycle.find((s) => s.key === "visit")?.value !== "Inspected" && (daysUntil(e.due) ?? 999) <= 60;
// …and no due date on an elevator that has never had a report. (After a report a
// blank due date is on purpose: a Red Tag / Scrapped / Inactive finish clears it.)
export const dueMissing = (e: Elevator) =>
  !e.due.trim() && e.lifecycle.find((s) => s.key === "visit")?.value !== "Inspected" && !e.lastReport;
export const money = (n: number) => "$" + n.toLocaleString(undefined, { maximumFractionDigits: 2 });

// Shown by a tab while the list hasn't arrived yet, or if it can't be reached.
export function RosterStatus({ error }: { error: string }) {
  const [trying, setTrying] = useState(false);
  if (!error) return <p className="mt-10 text-center text-sm text-ink-3">Loading your list…</p>;
  const retry = async () => {
    setTrying(true);
    await refreshRoster();
    setTrying(false);
  };
  return (
    <Glass pad className="mt-6">
      <p className="font-semibold text-danger">Couldn&apos;t load your elevator list.</p>
      <p className="mt-1 text-sm text-ink-2">{trying ? "Trying again…" : error}</p>
      <Button className="mt-4" onClick={retry} disabled={trying}>
        {trying ? "Trying…" : "Try again"}
      </Button>
    </Glass>
  );
}

// Parse a m/d/yyyy (or yyyy-mm-dd) due date to a Date for sorting/coloring.
function parseDue(s: string): Date | null {
  const p = parseDate(s);
  return p ? new Date(p.y, p.mo - 1, p.d) : null;
}
// Days from today until a due date (negative = overdue). null if unparseable.
export function daysUntil(s: string): number | null {
  const d = parseDue(s);
  if (!d) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - today.getTime()) / 86400000);
}
export const DUE_SOON_DAYS = 60;

// "10/3/2026" → "Saturday, October 3" (year added if it isn't this year). Used
// wherever the app talks to you about a date, so it reads like a person wrote it.
export function humanDate(s: string): string {
  const d = parseDue(s);
  if (!d) return s;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

// The report being filled in on the phone (becomes the PDF on "Finish report").
export type ReportDraft = {
  date: string;
  inspType: string;
  cycle: string;
  test1: string;
  test5: string;
  certIssue: string;
  tempCert?: string; // "No" | "30 days" | "60 days" (older drafts don't have it)
  condition: string;
  notes: string;
  added: AddedViolation[]; // violations from the list, each with an optional comment
  recommendations?: string[]; // typed (older drafts don't have these)
  comments?: string[];
};
export const TEMP_CERT = ["No", "30 days", "60 days"];

// "Save for later" keeps the draft on this phone under this key, one per elevator.
export const draftKey = (okla: string) => `eei_draft_${okla}`;

// Read a saved draft back, or null if there isn't a usable one.
export function loadDraft(okla: string): ReportDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(okla)) || "null") as ReportDraft | null;
    if (!d || !Array.isArray(d.added)) return null;
    // Older drafts could mark a list item as a recommendation or comment — those
    // become typed recommendations / comments now.
    const words = (a: AddedViolation) => [a.violation, a.comment].filter((x) => x?.trim()).join(" — ");
    return {
      ...d,
      added: d.added.filter((a) => a.kind === "V"),
      recommendations: [...(d.recommendations ?? []), ...d.added.filter((a) => a.kind === "R").map(words)],
      comments: [...(d.comments ?? []), ...d.added.filter((a) => a.kind === "C").map(words)],
    };
  } catch {
    return null;
  }
}

// A new, empty report — pre-filled with what we know from last time.
export function freshReport(e: Elevator): ReportDraft {
  return {
    date: "",
    inspType: e.lastYear.inspType,
    cycle: e.cycle,
    test1: e.lastYear.test1,
    test5: e.lastYear.test5,
    certIssue: e.lastYear.certIssue,
    tempCert: "No",
    condition: e.lastYear.condition,
    notes: "",
    added: [],
    recommendations: [],
    comments: [],
  };
}

// Is the whole system running? (null while checking.) Screens that describe what
// "is going out" must say so honestly when it's paused. silentSince: the
// automation should be running but hasn't checked in since then (see
// automationSilentSince in lib/switches.ts) — nothing is going out.
export function useAutomationStatus(): { master: boolean | null; silentSince: string | null } {
  const [st, setSt] = useState<{ master: boolean | null; silentSince: string | null }>({ master: null, silentSince: null });
  useEffect(() => {
    call("/api/switches?only=master")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { master?: boolean; silentSince?: string | null } | null) =>
        setSt({ master: d && typeof d.master === "boolean" ? d.master : null, silentSince: d?.silentSince ?? null }),
      )
      .catch(() => setSt({ master: null, silentSince: null }));
  }, []);
  return st;
}
export const useMasterOn = (): boolean | null => useAutomationStatus().master;

// The warning when the automation has gone quiet (no emails, no alerts).
export function AutomationSilent({ since }: { since: string | null }) {
  if (!since) return null;
  const when = new Date(since).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <div role="alert" className="mt-4 rounded-control border border-danger/40 bg-danger/10 px-4 py-3 text-sm">
      <p className="font-semibold text-danger">The automation hasn&apos;t run since {when}</p>
      <p className="mt-1 text-ink-2">
        No customer emails or phone alerts are going out. Check that Make&apos;s &ldquo;daily lifecycle&rdquo; scenario is on and that its
        scheduler key still matches pushRunSecret in the dashboard&apos;s Config tab.
      </p>
    </div>
  );
}

// "2026-11-28T15:00:00Z" → "Sat, Nov 28" (on the phone's clock).
export const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

// One elevator in a list: building, city and type, with its due-date dot.
export function UnitRow({ u, onPick, showAccount }: { u: Elevator; onPick: (e: Elevator) => void; showAccount?: boolean }) {
  return (
    <button onClick={() => onPick(u)} className="row" aria-label={[u.building, u.city, u.type].filter(Boolean).join(", ")}>
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold">{u.building}</div>
        <div className="mt-0.5 truncate text-sm text-ink-2">
          {[u.city, u.type, showAccount ? u.account : ""].filter(Boolean).join(" · ")}
        </div>
      </div>
      <DueDot days={daysUntil(u.due)} fallback={u.due} />
    </button>
  );
}
