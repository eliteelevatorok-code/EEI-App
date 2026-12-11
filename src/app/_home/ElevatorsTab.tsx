import { useState } from "react";
import { canonicalFolder, folderNames, groupByFolder } from "@/lib/folders";
import { type Account, type Elevator } from "@/lib/data";
import { Button, List, PlusIcon, Screen, SearchIcon, SectionLabel, Segmented, Title } from "@/components/ui";
import { DUE_SOON_DAYS, RosterStatus, UnitRow, daysUntil } from "./shared";

// The Elevators tab.

// Folders just made by typing a name, still empty. Kept here (not on the sheet) so
// they stay while the app is open; a folder with no elevator goes away on reload.
const newFolders = new Set<string>();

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
  const [mode, setMode] = useState<"all" | "folders" | "soon">("all");
  const [typed, setTyped] = useState(""); // the "New folder" box
  const [, redraw] = useState(0);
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
  const named = folderNames(accounts);
  const byFolder = groupByFolder(
    list.flatMap((a) => a.units.filter((u) => matches(u, a.name))).sort(byDue),
    query ? [] : [...newFolders].filter((f) => !named.includes(f)),
  );
  function addFolder() {
    const name = canonicalFolder(typed, [...named, ...newFolders]);
    if (!name) return;
    newFolders.add(name);
    setTyped("");
    redraw((n) => n + 1);
  }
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
            ["folders", "Folders"],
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

      {accounts && mode === "folders" && (
        <>
          <div className="mt-4 flex gap-2.5">
            <input
              className="input min-w-0 flex-1"
              placeholder="New folder name"
              maxLength={60}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addFolder()}
            />
            <Button variant="soft" className="shrink-0 px-5" onClick={addFolder} disabled={!canonicalFolder(typed, [])}>
              Add
            </Button>
          </div>
          {byFolder.map((g) => (
            <div key={g.name}>
              <SectionLabel>
                {g.name} · {g.units.length}
              </SectionLabel>
              {g.units.length > 0 ? (
                <List>
                  {g.units.map((u) => (
                    <UnitRow key={u.okla} u={u} onPick={onPick} showAccount />
                  ))}
                </List>
              ) : (
                <p className="px-1 text-sm text-ink-3">Empty. Open an elevator and tap Move under Folder to put it here.</p>
              )}
            </div>
          ))}
          {byFolder.length === 0 && <p className="mt-8 text-center text-sm text-ink-3">No matches.</p>}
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
