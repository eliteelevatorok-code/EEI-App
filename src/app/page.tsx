"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { dropElevator, patchElevator, refreshRoster } from "@/lib/roster-store";
import { useClerk } from "@clerk/nextjs";
import { type Elevator } from "@/lib/data";
import { folderNames } from "@/lib/folders";
import { AssistantButton } from "@/components/Assistant";
import { ElevatorsIcon, MoneyIcon, SettingsIcon, TabBar, TodayIcon, go, ReloadIcon } from "@/components/ui";
import { ElevatorsTab } from "./_home/ElevatorsTab";
import { MoneyTab } from "./_home/MoneyTab";
import { NewElevator } from "./_home/NewElevator";
import { Profile } from "./_home/Profile";
import { Report } from "./_home/Report";
import { SettingsTab } from "./_home/SettingsTab";
import { TodayTab, todayLists } from "./_home/TodayTab";
import { inspectWhy, useRoster, type Stage, type Tab } from "./_home/shared";

// The app's home screen. Each tab and screen lives in its own file in ./_home/.
// All styling comes from the style guide (src/app/globals.css) and the pieces in
// src/components/ui.tsx — no raw colors or one-off looks in these files.

// True only in the phone's browser. The app screen is drawn there, not on the
// server first: the server runs on a different clock and time zone, so things
// like "Good afternoon" and today's date came out differently and React threw a
// mismatch error on every load (found by break-testing).
const noop = () => () => {};
const useOnPhone = () => useSyncExternalStore(noop, () => true, () => false);

export default function Home() {
  const onPhone = useOnPhone();
  return onPhone ? <App /> : <div className="min-h-dvh" />;
}

function App() {
  const { signOut } = useClerk();
  const roster = useRoster();
  // A summary alert links to /?tab=today; otherwise start on Today too.
  const [tab, setTab] = useState<Tab>(() => {
    const t = typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("tab");
    return (["today", "elevators", "money", "settings"] as string[]).includes(t ?? "") ? (t as Tab) : "today";
  });
  const [stage, setStage] = useState<Stage>("tabs");
  const [selected, setSelected] = useState<Elevator | null>(null);
  const [copyFrom, setCopyFrom] = useState<Elevator | null>(null); // "Copy to new elevator" starts the New elevator form from this one
  // Where each tab was scrolled to, so coming back from an elevator lands you
  // where you were in the list.
  const scrollSpots = useRef<Record<string, number>>({});
  // The address bar always says which screen is open (?tab=… plus &open=<okla>
  // for an elevator, &report=<okla> for its report — see the effect below), so a
  // reload — or a phone alert linking to /?open=<okla> — lands on that screen
  // once the list is available.
  const [openAt, setOpenAt] = useState(() => {
    const q = typeof window === "undefined" ? null : new URLSearchParams(window.location.search);
    return { okla: q?.get("report") || q?.get("open") || "", report: !!q?.get("report") };
  });
  if (openAt.okla && roster.accounts) {
    const hit = roster.accounts.flatMap((a) => a.units).find((u) => u.okla === openAt.okla);
    setOpenAt({ okla: "", report: false });
    if (hit) {
      setSelected(hit);
      setStage(openAt.report ? "report" : "profile");
    }
  }
  useEffect(() => {
    if (openAt.okla) return; // still waiting to open the screen from the address
    const q = new URLSearchParams({ tab });
    if ((stage === "profile" || stage === "report") && selected) q.set(stage === "report" ? "report" : "open", selected.okla);
    const url = `${window.location.pathname}?${q}`;
    if (url !== window.location.pathname + window.location.search) window.history.replaceState(null, "", url);
  }, [tab, stage, selected, openAt.okla]);

  // Always ends on the sign-in page — even if Clerk can't be reached (gives it 5s).
  const logout = async () => {
    try {
      await Promise.race([signOut(), new Promise((done) => setTimeout(done, 5000))]);
    } catch {
      /* go anyway */
    }
    window.location.assign(new URL("/sign-in", window.location.origin).href);
  };

  // Every change glides (see go() in components/ui.tsx). Leaving the tabs saves
  // the scroll spot; returning to them restores it; anything else starts at the top.
  const to = (next: Stage, pick?: Elevator) => {
    if (stage === "tabs") scrollSpots.current[tab] = window.scrollY;
    go(
      () => {
        if (pick) setSelected(pick);
        setStage(next);
      },
      () => window.scrollTo(0, next === "tabs" ? (scrollSpots.current[tab] ?? 0) : 0),
    );
  };
  const switchTab = (t: Tab) => {
    if (t === tab && stage === "tabs") return window.scrollTo({ top: 0, behavior: "smooth" }); // tap again = back to top
    if (stage === "tabs") scrollSpots.current[tab] = window.scrollY;
    go(
      () => {
        setTab(t);
        setStage("tabs");
      },
      () => window.scrollTo(0, scrollSpots.current[t] ?? 0),
    );
  };
  const pick = (e: Elevator) => to("profile", e);
  // A saved edit on the profile: keep it on screen and in the phone's copy of the list.
  const changed = (e: Elevator) => {
    setSelected(e);
    patchElevator(e);
  };

  const badge = roster.accounts ? (() => {
    const t = todayLists(roster.accounts);
    return t.needs.length + t.overdue.length;
  })() : 0;
  const TAB_LABEL: Record<Tab, string> = { today: "Today", elevators: "Elevators", money: "Money", settings: "Settings" };
  // The tab bar shows on the tabs and on an elevator's profile; the report and
  // new-elevator screens have their own buttons at the bottom instead.
  const showTabs = stage === "tabs" || stage === "profile";

  // The open elevator, as the latest copy of the list has it — so when a fresh
  // copy arrives from the dashboard, the open profile updates too. (A brand-new
  // elevator isn't in the list until the next refresh, so fall back to `selected`.)
  const live =
    (selected && roster.accounts?.flatMap((a) => a.units).find((u) => u.okla === selected.okla)) || selected;

  let screen: React.ReactNode;
  if (stage === "new") {
    screen = (
      <NewElevator
        key={copyFrom?.okla ?? "blank"}
        from={copyFrom}
        folders={folderNames(roster.accounts)}
        onBack={() => to("tabs")}
        onCreated={(e) => to("profile", e)}
      />
    );
  } else if ((stage === "profile" || (stage === "report" && !!live && inspectWhy(live) !== null)) && live) {
    screen = (
      <Profile
        key={live.okla}
        elevator={live}
        onChange={changed}
        backLabel={TAB_LABEL[tab]}
        onBack={() => to("tabs")}
        onStartReport={() => to("report")}
        folders={folderNames(roster.accounts)}
        onCopy={() => {
          setCopyFrom(live);
          to("new");
        }}
        onRemoved={() => {
          dropElevator(live.okla);
          to("tabs");
          void refreshRoster();
        }}
      />
    );
  } else if (stage === "report" && selected) {
    // The latest copy (live), not the one captured when the elevator was opened —
    // so an answer entered a moment ago (e.g. the safety test) is on the report.
    screen = <Report key={selected.okla} elevator={live ?? selected} onBack={() => to("profile")} onDone={() => to("tabs")} />;
  } else if (tab === "today") {
    screen = <TodayTab accounts={roster.accounts} error={roster.error} onPick={pick} />;
  } else if (tab === "elevators") {
    screen = (
      <ElevatorsTab
        accounts={roster.accounts}
        error={roster.error}
        onPick={pick}
        onNew={() => {
          setCopyFrom(null);
          to("new");
        }}
      />
    );
  } else if (tab === "money") {
    screen = <MoneyTab accounts={roster.accounts} error={roster.error} onPick={pick} />;
  } else {
    screen = <SettingsTab onLogout={logout} />;
  }

  return (
    <>
      {screen}
      {/* Reload, opposite the assistant button — comes back to this same screen. */}
      <button
        type="button"
        onClick={() => window.location.reload()}
        className={"reload-fab glass-strong " + (showTabs ? "ask-fab-tabs" : stage === "report" ? "ask-fab-bar" : "")}
        aria-label="Reload"
      >
        <ReloadIcon />
      </button>
      <AssistantButton
        context={(stage === "profile" || stage === "report") && live ? { okla: live.okla, building: live.building } : null}
        lift={showTabs ? "tabs" : stage === "report" ? "bar" : "none"}
      />
      {showTabs && (
        <TabBar<Tab>
          value={tab}
          onChange={switchTab}
          tabs={[
            { key: "today", label: "Today", icon: <TodayIcon />, badge },
            { key: "elevators", label: "Elevators", icon: <ElevatorsIcon /> },
            { key: "money", label: "Money", icon: <MoneyIcon /> },
            { key: "settings", label: "Settings", icon: <SettingsIcon /> },
          ]}
        />
      )}
    </>
  );
}
