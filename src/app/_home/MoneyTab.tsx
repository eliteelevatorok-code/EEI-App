import { useEffect, useState } from "react";
import { call } from "@/lib/net";
import { type Account, type Elevator } from "@/lib/data";
import { Glass, List, Screen, SectionLabel, Title } from "@/components/ui";
import { RosterStatus, humanDate, money, priceOf, stage, useMasterOn } from "./shared";

// The Money tab.

// One row on the Money tab: building, what stage the bill is at, and the amount.

function paidBits(invoice: string, tripDay: string, paidOn: string, extra = ""): string {
  const bits = [
    extra,
    invoice && invoice !== "Sent" ? `Invoice ${invoice}` : "",
    tripDay ? `Trip ${humanDate(tripDay)}` : "",
    paidOn ? `Paid ${humanDate(paidOn)}` : "",
  ].filter(Boolean);
  return bits.join(" · ") || "Paid";
}

function MoneyRow({ u, note, onPick }: { u: Elevator; note: string; onPick: (e: Elevator) => void }) {
  return (
    <button onClick={() => onPick(u)} className="row" aria-label={`${u.building}: ${note}`}>
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold">{u.building}</div>
        <div className="mt-0.5 truncate text-sm text-ink-2">{note}</div>
      </div>
      <span className={"font-semibold tabular-nums " + (priceOf(u) ? "" : "text-warn")}>{priceOf(u) ? money(priceOf(u)) : "No price"}</span>
    </button>
  );
}

// One line of the dashboard's Payments tab (src/lib/payments.ts) — every payment
// ever, kept after the yearly reset clears the elevator's Invoice / Paid steps.
type PaymentLine = { paidOn: string; okla: string; building: string; account: string; amount: number; invoice: string; tripDay: string };
// A bill carried over unpaid when next year's cycle started (dashboard "Unpaid bills" tab).
type CarriedBill = { billedOn: string; okla: string; building: string; amount: number; invoice: string };

// Money: bills that are out and not paid yet, reports about to be billed, and
// what's been collected this cycle. Read from the same list as the other tabs.
export function MoneyTab({ accounts, error, onPick }: { accounts: Account[] | null; error: string; onPick: (e: Elevator) => void }) {
  const master = useMasterOn();
  const [payments, setPayments] = useState<PaymentLine[] | null>(null);
  const [carried, setCarried] = useState<CarriedBill[]>([]);
  useEffect(() => {
    call("/api/payments")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { payments?: PaymentLine[]; unpaid?: CarriedBill[] } | null) => {
        setPayments(d?.payments ?? []);
        setCarried(d?.unpaid ?? []);
      })
      .catch(() => setPayments([]));
  }, []);
  if (!accounts) {
    return (
      <Screen bottomSpace>
        <Title eyebrow="Bills and payments">Money</Title>
        <RosterStatus error={error} />
      </Screen>
    );
  }
  const all = accounts.flatMap((a) => a.units);
  const paid = (u: Elevator) => stage(u, "paid") === "Paid";
  const outstanding = all.filter((u) => stage(u, "invoice") === "Sent" && !paid(u));
  const toBill = all.filter((u) => stage(u, "report") === "Sent" && stage(u, "invoice") !== "Sent" && !paid(u));
  const sum = (list: Elevator[]) => list.reduce((n, u) => n + priceOf(u), 0);
  // Collected this year: the Payments log, plus any elevator marked Paid that
  // the automation hasn't logged yet (it logs it within the hour, at the reset).
  const year = String(new Date().getFullYear());
  const logged = (payments ?? []).filter((p) => p.paidOn.endsWith(year)).reverse();
  const unlogged = all.filter((u) => paid(u) && !logged.some((p) => p.okla === u.okla && p.tripDay === stage(u, "tripDay")));
  const collectedTotal = logged.reduce((n, p) => n + p.amount, 0) + sum(unlogged);
  const collectedCount = logged.length + unlogged.length;
  const byOkla = new Map(all.map((u) => [u.okla, u]));
  // Nothing is billed or reset while the whole system, or that elevator, is paused.
  const held = (u: Elevator) => master === false || u.active === false;

  return (
    <Screen bottomSpace>
      <Title eyebrow="Bills and payments">Money</Title>
      {master === false && (
        <Glass pad className="mt-4">
          <p className="text-[15px] text-ink-2">
            <span className="font-semibold text-danger">The whole system is paused</span> — no invoices, reminders or
            emails go out until it&apos;s turned back on (Settings → System).
          </p>
        </Glass>
      )}

      <div className="mt-6 grid grid-cols-2 gap-3">
        <Glass pad>
          <div className="text-sm text-ink-2">Waiting on</div>
          <div className="mt-1 text-[26px] font-bold tracking-tight tabular-nums">
            {money(sum(outstanding) + carried.reduce((n, b) => n + b.amount, 0))}
          </div>
          <div className="text-xs text-ink-3">
            {outstanding.length + carried.length} {outstanding.length + carried.length === 1 ? "bill" : "bills"} out
          </div>
        </Glass>
        <Glass pad>
          <div className="text-sm text-ink-2">Collected in {year}</div>
          <div className="mt-1 text-[26px] font-bold tracking-tight tabular-nums text-accent-ink">
            {payments === null ? "…" : money(collectedTotal)}
          </div>
          <div className="text-xs text-ink-3">{collectedCount} paid</div>
        </Glass>
      </div>

      <SectionLabel>Waiting on payment · {outstanding.length + carried.length}</SectionLabel>
      {outstanding.length + carried.length > 0 ? (
        <List>
          {outstanding.map((u) => (
            <MoneyRow
              key={u.okla}
              u={u}
              onPick={onPick}
              note={stage(u, "followUps") ? `Reminder ${stage(u, "followUps")}` : "Invoice sent"}
            />
          ))}
          {/* Unpaid from an earlier cycle — the app checks QuickBooks for these every hour. */}
          {carried.map((b) => {
            const u = byOkla.get(b.okla);
            const inner = (
              <>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{b.building}</div>
                  <div className="mt-0.5 truncate text-sm text-warn">Unpaid from last time{b.billedOn ? ` · billed ${humanDate(b.billedOn)}` : ""}</div>
                </div>
                <span className="font-semibold tabular-nums">{money(b.amount)}</span>
              </>
            );
            return u ? (
              <button key={`carried-${b.okla}-${b.invoice}`} onClick={() => onPick(u)} className="row" aria-label={`${b.building}: unpaid from last time`}>
                {inner}
              </button>
            ) : (
              <div key={`carried-${b.okla}-${b.invoice}`} className="row">
                {inner}
              </div>
            );
          })}
        </List>
      ) : (
        <p className="px-1 text-sm text-ink-3">No unpaid bills.</p>
      )}

      {toBill.length > 0 && (
        <>
          <SectionLabel>Being billed now · {toBill.length}</SectionLabel>
          <List>
            {toBill.map((u) => (
              <MoneyRow key={u.okla} u={u} onPick={onPick} note={held(u) ? "Report filed — billing paused" : "Report filed — invoice going out"} />
            ))}
          </List>
        </>
      )}

      <SectionLabel>Paid in {year} · {collectedCount}</SectionLabel>
      {collectedCount > 0 ? (
        <List>
          {unlogged.map((u) => (
            <MoneyRow
              key={`now-${u.okla}`}
              u={u}
              onPick={onPick}
              note={paidBits(stage(u, "invoice"), stage(u, "tripDay"), "", held(u) ? "Paid" : "Paid — next year's cycle is being set")}
            />
          ))}
          {logged.map((p, i) => {
            const u = byOkla.get(p.okla);
            return (
              // An elevator no longer on the dashboard has no profile to open, so its
              // line is plain text, not a button that does nothing.
              u ? (
                <button key={`${p.okla}-${p.invoice}-${i}`} onClick={() => onPick(u)} className="row" aria-label={`${p.building}: ${paidBits(p.invoice, p.tripDay, p.paidOn)}`}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{p.building}</div>
                    <div className="mt-0.5 truncate text-sm text-ink-2">{paidBits(p.invoice, p.tripDay, p.paidOn)}</div>
                  </div>
                  <span className="font-semibold tabular-nums">{money(p.amount)}</span>
                </button>
              ) : (
                <div key={`${p.okla}-${p.invoice}-${i}`} className="row">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{p.building}</div>
                    <div className="mt-0.5 truncate text-sm text-ink-2">{paidBits(p.invoice, p.tripDay, p.paidOn)} · no longer on the dashboard</div>
                  </div>
                  <span className="font-semibold tabular-nums">{money(p.amount)}</span>
                </div>
              )
            );
          })}
        </List>
      ) : (
        <p className="px-1 text-sm text-ink-3">{payments === null ? "Loading…" : `Nothing paid yet in ${year}.`}</p>
      )}
    </Screen>
  );
}
