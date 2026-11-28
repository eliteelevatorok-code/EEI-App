import { useState } from "react";
import { type Account, type Elevator } from "@/lib/data";
import { List, PlusIcon, Screen, SearchIcon, SectionLabel, Segmented, Title } from "@/components/ui";
import { DUE_SOON_DAYS, RosterStatus, UnitRow, daysUntil } from "./shared";

// The Elevators tab.

// Elevators: every elevator, searchable, grouped by account; + adds a new one.
export function ElevatorsTab({
  accounts,
  error,
  onPick,
  onNew,
}: {
  accounts: Account[] | null;
  error: string;
  onPick: (e: Elevator) => void;
  onNew: () => void;
}) {
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"all" | "soon">("all");
  const query = q.trim().toLowerCase();

  const matches = (u: Elevator, accountName: string) =>
    !query ||
    u.building.toLowerCase().includes(query) ||
    u.okla.includes(query) ||
    accountName.toLowerCase().includes(query);
  const byDue = (a: Elevator, b: Elevator) => {
    const da = daysUntil(a.due), db = daysUntil(b.due);
    if (da === null) return 1;
    if (db === null) return -1;
    return da - db;
  };
  // "All" = grouped by account, soonest-due first. "Due soon" = one flat list
  // within the window. (Plain calculations — the roster is small.)
  const list = accounts ?? [];
  const grouped = list
    .map((a) => ({ ...a, units: a.units.filter((u) => matches(u, a.name)).sort(byDue) }))
    .filter((a) => a.units.length > 0);
  const dueSoon = list
    .flatMap((a) => a.units.filter((u) => matches(u, a.name)))
    .filter((u) => {
      const d = daysUntil(u.due);
      return d !== null && d <= DUE_SOON_DAYS;
    })
    .sort(byDue);
  const count = list.reduce((n, a) => n + a.units.length, 0);

  return (
    <Screen bottomSpace>
      <div className="flex items-end justify-between">
        <Title eyebrow={accounts ? `${count} on the dashboard` : " "}>Elevators</Title>
        <button onClick={onNew} className="icon-btn btn-primary" aria-label="New elevator">
          <PlusIcon />
        </button>
      </div>

      <label className="relative mt-5 block">
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3">
          <SearchIcon />
        </span>
        <input
          className="input pl-10"
          placeholder="Search buildings, accounts, or OK #"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </label>

      <div className="mt-3">
        <Segmented
          options={[
            ["all", "All"],
            ["soon", "Due soon"],
          ]}
          value={mode}
          onChange={setMode}
        />
      </div>

      {!accounts && <RosterStatus error={error} />}

      {accounts && mode === "all" && (
        <>
          {grouped.map((a) => (
            <div key={a.name}>
              <SectionLabel>
                {a.name} · {a.units.length}
              </SectionLabel>
              <List>
                {a.units.map((u) => (
                  <UnitRow key={u.okla} u={u} onPick={onPick} />
                ))}
              </List>
            </div>
          ))}
          {grouped.length === 0 && <p className="mt-8 text-center text-sm text-ink-3">No matches.</p>}
        </>
      )}

      {accounts && mode === "soon" && (
        <>
          <SectionLabel>Due within {DUE_SOON_DAYS} days</SectionLabel>
          {dueSoon.length > 0 ? (
            <List>
              {dueSoon.map((u) => (
                <UnitRow key={u.okla} u={u} onPick={onPick} showAccount />
              ))}
            </List>
          ) : (
            <p className="mt-4 text-center text-sm text-ink-3">Nothing due in the next {DUE_SOON_DAYS} days.</p>
          )}
        </>
      )}
    </Screen>
  );
}
