import { useEffect, useState } from "react";
import { call, postJson } from "@/lib/net";
import { getInstallState, subscribeInstall, triggerInstall } from "@/lib/pwa-install";
import { alertsState, enableAlerts, type AlertState } from "@/lib/push-client";
import { FONT_SCALES, FONT_SCALE_LABELS, currentFontScale, saveFontScale } from "@/lib/prefs";
import { DASHBOARD_URL } from "@/lib/dashboard";
import { refreshRoster } from "@/lib/roster-store";
import { Button, Chips, Glass, Pill, Screen, SectionLabel, Title, buzz } from "@/components/ui";
import { AutomationSilent, dayOf, humanDate, useAutomationStatus } from "./shared";

// The Settings tab.

// Reads the app-wide install state captured at startup (see lib/pwa-install).
// Because the browser's install event is captured on load — not when this sheet
// opens — the button is available here even though the event fired earlier.
// (Settings only ever opens after a tap, so reading browser-only state up front is safe.)
function useInstall() {
  const [state, setState] = useState(getInstallState);
  useEffect(() => subscribeInstall(() => setState(getInstallState())), []);
  const [installMsg, setInstallMsg] = useState("");
  const install = () => {
    setInstallMsg("");
    triggerInstall()
      .then((ok) => setInstallMsg(ok ? "Installed. You can open it from your home screen." : "Not installed. Chrome will offer it again next time you open the app."))
      .catch(() => setInstallMsg("Chrome couldn't open the install window. Use Chrome's ⋮ menu → Install app instead."));
  };
  return { installed: state.installed, canInstall: state.canInstall, install, installMsg };
}

// Settings → Calendly: is the booking page in the scheduling email offering
// times? If not, why (in plain words), and a "Fix Calendly" button for what the
// app can change — with "Are you sure?" listing exactly what changes
// (src/lib/calendlyCheck.ts).
type CalCheck = {
  connected: boolean;
  error?: string;
  link?: string;
  weekly?: string[];
  hoursZone?: string;
  openTimes?: number;
  openDays?: number;
  firstOpen?: string;
  problems: string[];
  fixes: string[];
};
function CalendlyCard() {
  const [c, setC] = useState<CalCheck | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    call("/api/calendly")
      .then((r) => (r.ok ? r.json() : null))
      .then(setC)
      .catch(() => setC(null));
  }, []);
  async function fix() {
    setBusy(true);
    setErr("");
    try {
      const d = await postJson<{ check?: CalCheck }>("/api/calendly", { fix: true });
      if (!d.check) throw new Error("Calendly didn't answer — try again.");
      buzz();
      setC(d.check);
      setSure(false);
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Fix failed");
    } finally {
      setBusy(false);
    }
  }
  if (!c) {
    return (
      <>
        <SectionLabel>Calendly</SectionLabel>
        <Glass pad>
          <div className="h-24 animate-pulse rounded-field bg-fill" aria-hidden />
          <p className="sr-only">Checking Calendly…</p>
        </Glass>
      </>
    );
  }
  const good = c.connected && !c.problems.length;
  return (
    <>
      <SectionLabel>Calendly</SectionLabel>
      <Glass pad>
        <div className="flex items-center justify-between">
          <span className="text-[15px]">Booking page</span>
          <Pill tone={good ? "green" : "red"} dot>
            {!c.connected ? "Not connected" : c.openTimes ? "Offering days" : "No open days"}
          </Pill>
        </div>
        {c.error && <p className="mt-2 text-sm text-danger">{c.error}</p>}
        {c.connected && (
          <p className="mt-2 text-sm text-ink-3">
            {c.openTimes
              ? `${c.openDays ?? c.openTimes} open days in the next 4 weeks${c.firstOpen ? ` — first ${dayOf(c.firstOpen)}` : ""}.`
              : "Customers see “No openings at the moment.”"}{" "}
            Hours: {c.weekly?.length ? c.weekly.join(" · ") : "none set"}
            {c.hoursZone ? ` (${c.hoursZone} time)` : ""}.
          </p>
        )}
        {c.problems.length > 0 && (
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-[15px] text-ink-2">
            {c.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        {c.fixes.length > 0 &&
          (sure ? (
            <div className="mt-4">
              <p className="text-[15px] font-semibold">Are you sure? This changes Calendly:</p>
              <ul className="mt-1 flex list-disc flex-col gap-1 pl-5 text-[15px] text-ink-2">
                {c.fixes.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              {err && <p className="mt-2 text-sm font-semibold text-danger">{err}</p>}
              <div className="mt-3 flex flex-col gap-2.5">
                <Button full onClick={fix} disabled={busy}>
                  {busy ? "Fixing…" : "Yes, fix it"}
                </Button>
                <Button variant="secondary" full onClick={() => setSure(false)} disabled={busy}>
                  Back
                </Button>
              </div>
            </div>
          ) : (
            <Button full onClick={() => setSure(true)} className="mt-4">
              Fix Calendly
            </Button>
          ))}
        {c.link && (
          <a href={c.link} target="_blank" rel="noopener noreferrer" className="btn btn-secondary mt-2.5 w-full">
            Open the booking page
          </a>
        )}
      </Glass>
    </>
  );
}


type RemovedItem = { row: number; okla: string; building: string; city: string; archivedAt: string };

function whenArchived(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return humanDate(iso) || iso;
  return d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function RemovedList() {
  const [items, setItems] = useState<RemovedItem[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => {
    let gone = false;
    call("/api/elevators/removed")
      .then((r) => r.json())
      .then((d: { items?: RemovedItem[]; error?: string }) => {
        if (gone) return;
        if (!d.items) throw new Error(d.error || "Couldn't load removed elevators.");
        setItems(d.items);
      })
      .catch((e: unknown) => {
        if (!gone) setError(e instanceof Error ? e.message : "Couldn't load removed elevators.");
      });
    return () => {
      gone = true;
    };
  }, []);
  const restore = async (okla: string) => {
    setBusy(okla);
    setError("");
    try {
      await postJson("/api/elevators/restore", { okla });
      buzz();
      setItems((cur) => (cur ?? []).filter((i) => i.okla !== okla));
      void refreshRoster();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't restore it.");
    } finally {
      setBusy("");
    }
  };
  return (
    <>
      <SectionLabel>Removed</SectionLabel>
      <Glass pad>
        <p className="mb-3 text-sm text-ink-3">
          Elevators taken out of the app are parked here. Restore puts one back on the list.
        </p>
        {error && <p className="mb-3 text-sm font-semibold text-danger">{error}</p>}
        {items === null && !error && <p className="text-sm text-ink-3">Checking…</p>}
        {items && items.length === 0 && <p className="text-sm text-ink-3">None right now.</p>}
        {items && items.length > 0 && (
          <ul className="divide-y divide-line">
            {items.map((i) => (
              <li key={`${i.okla}-${i.row}`} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-semibold">{i.building || "Elevator"}</div>
                  <div className="text-sm text-ink-3">OK# {i.okla}{i.city ? ` · ${i.city}` : ""}{i.archivedAt ? ` · ${whenArchived(i.archivedAt)}` : ""}</div>
                </div>
                <Button
                  variant="soft"
                  className="shrink-0 px-4 py-2.5 text-sm"
                  disabled={busy === i.okla}
                  onClick={() => void restore(i.okla)}
                >
                  {busy === i.okla ? "Restoring…" : "Restore"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Glass>
    </>
  );
}

export function SettingsTab({ onLogout }: { onLogout: () => Promise<void> }) {
  const [leaving, setLeaving] = useState(false);
  const { installed, canInstall, install, installMsg } = useInstall();
  const [scale, setScale] = useState(currentFontScale);

  // Live master-switch state, so the System card shows on/off at a glance.
  const { master, silentSince } = useAutomationStatus();

  // Rule for this screen: a card appears only when it needs something from you.
  // Already installed / alerts already on / Drive already connected → nothing shown.

  // Can the app still save finished reports to Google Drive? (?drive=… is the
  // result of coming back from Google's sign-in page.) null = still checking.
  const [drive, setDrive] = useState<boolean | null>(null);
  const [driveResult] = useState(() =>
    typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("drive") || "",
  );
  useEffect(() => {
    call("/api/google/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { connected?: boolean } | null) => setDrive(d ? Boolean(d.connected) : null))
      .catch(() => setDrive(null));
  }, []);

  // Is billing on the real QuickBooks company yet? (?qb=… is the result of coming
  // back from Intuit's sign-in page.) null = still checking.
  // `reconnect`: QuickBooks stopped accepting the sign-in (expired, or
  // disconnected from the QuickBooks side) — "real" or "test" company.
  type QbState = { real: boolean; haveKeys: boolean; reconnect: "" | "real" | "test" };
  const [qb, setQb] = useState<QbState | null>(null);
  const [qbResult] = useState(() =>
    typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("qb") || "",
  );
  useEffect(() => {
    call("/api/quickbooks/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Partial<QbState> | null) =>
        setQb(d ? { real: Boolean(d.real), haveKeys: Boolean(d.haveKeys), reconnect: d.reconnect === "real" || d.reconnect === "test" ? d.reconnect : "" } : null),
      )
      .catch(() => setQb(null));
  }, []);

  // null = still checking (so nothing flashes up and disappears).
  const [alerts, setAlerts] = useState<AlertState | null>(null);
  const [alertBusy, setAlertBusy] = useState(false);
  const [alertMsg, setAlertMsg] = useState("");
  const [alertOk, setAlertOk] = useState("");
  useEffect(() => {
    alertsState().then(setAlerts).catch(() => setAlerts("off"));
  }, []);
  const turnOnAlerts = async () => {
    setAlertBusy(true);
    setAlertMsg("");
    try {
      const next = await enableAlerts();
      setAlerts(next);
      if (next === "on") setAlertOk("Alerts are on. You'll get a buzz when something needs you.");
      else if (next === "off") setAlertMsg("Alerts didn't turn on. Tap again, and choose Allow when your phone asks.");
    } catch (e) {
      setAlertMsg(e instanceof Error ? e.message : "Alerts didn't turn on — tap again.");
    } finally {
      setAlertBusy(false);
    }
  };

  const sizeLabels = FONT_SCALES.map((s) => FONT_SCALE_LABELS[s]);
  const setSize = (label: string) => {
    const s = FONT_SCALES.find((x) => FONT_SCALE_LABELS[x] === label) ?? 1;
    setScale(s);
    saveFontScale(s);
  };

  const buildSha = process.env.NEXT_PUBLIC_BUILD_SHA || "local";
  const buildTime = process.env.NEXT_PUBLIC_BUILD_TIME || "";

  return (
    <Screen bottomSpace>
      <Title eyebrow="This phone and the system">Settings</Title>

      {/* Only when Chrome has checked and says the app isn't on this phone yet. */}
      {canInstall && !installed && (
        <>
          <SectionLabel>This device</SectionLabel>
          <Glass pad>
            <p className="mb-3 text-[15px] text-ink-2">Add EEI Field Reports to this phone as an app.</p>
            <Button full onClick={install}>
              Install the app
            </Button>
          </Glass>
        </>
      )}
      {/* Outside the card: a dismissed install takes the card away with it. */}
      {installMsg && <p className={"mt-2 px-1 text-sm font-semibold " + (installed ? "text-accent-ink" : "text-danger")} role="status">{installMsg}</p>}

      {alertOk && (
        <p className="mt-2 px-1 text-sm font-semibold text-accent-ink" role="status">{alertOk}</p>
      )}

      {alerts && alerts !== "on" && (
        <>
          <SectionLabel>Alerts</SectionLabel>
          <Glass pad>
            {alerts === "blocked" ? (
              <p className="text-[15px] text-ink-2">
                Alerts are blocked for this site in your phone&apos;s settings. Turn notifications back on for
                eeireports.sbs, then come back here.
              </p>
            ) : alerts === "unsupported" ? (
              <p className="text-[15px] text-ink-2">
                This browser can&apos;t do phone alerts. Open the app in Chrome on your phone, then turn alerts on.
              </p>
            ) : (
              <>
                <p className="mb-3 text-[15px] text-ink-2">
                  Get a buzz on this phone when something needs you — even when the app is closed.
                </p>
                <Button full onClick={turnOnAlerts} disabled={alertBusy}>
                  {alertBusy ? "Turning on…" : "Turn on alerts"}
                </Button>
                {alertMsg && <p className="mt-2 text-sm font-semibold text-danger">{alertMsg}</p>}
              </>
            )}
          </Glass>
        </>
      )}

      {(drive === false || driveResult === "failed") && (
        <>
          <SectionLabel>Google Drive</SectionLabel>
          <Glass pad>
            <p className="mb-3 text-[15px] text-ink-2">
              {driveResult === "failed"
                ? "That didn't go through. Try again, and choose Allow on Google's page."
                : "Finished reports can't be saved to Drive or emailed until you sign in to Google again."}
            </p>
            {/* A full page visit (not a fetch): Google's sign-in page takes over, then comes back here. */}
            <a href="/api/google/connect" className="btn btn-primary w-full">
              Connect Google Drive
            </a>
          </Glass>
        </>
      )}

      {qb && (qb.reconnect || !qb.real) && (
        <>
          <SectionLabel>QuickBooks</SectionLabel>
          <Glass pad>
            <p className="mb-3 text-[15px] text-ink-2">
              {qbResult === "failed"
                ? "That didn't go through. Try again, and choose Connect on the QuickBooks page."
                : qb.reconnect
                  ? `QuickBooks stopped accepting the app's sign-in${qb.reconnect === "test" ? " for the test company" : ""}. Bills can't go out until you sign in again.`
                  : qb.haveKeys
                    ? "Bills still go to the QuickBooks test company. Connect your real QuickBooks to bill customers."
                    : "Bills still go to the QuickBooks test company. Your QuickBooks production keys need to be added to the dashboard's Config tab first."}
            </p>
            {/* A full page visit (not a fetch): Intuit's sign-in page takes over, then comes back here. */}
            {qb.reconnect ? (
              <a href={qb.reconnect === "test" ? "/api/quickbooks/connect?company=test" : "/api/quickbooks/connect"} className="btn btn-primary w-full">
                Reconnect QuickBooks
              </a>
            ) : (
              qb.haveKeys && (
                <a href="/api/quickbooks/connect" className="btn btn-primary w-full">
                  Connect QuickBooks
                </a>
              )
            )}
          </Glass>
        </>
      )}

      <CalendlyCard />

      <SectionLabel>Text size</SectionLabel>
      <Glass pad>
        <Chips options={sizeLabels} value={FONT_SCALE_LABELS[scale]} onChange={setSize} />
      </Glass>

      <SectionLabel>System</SectionLabel>
      <Glass pad>
        <div className="mb-4 flex items-center justify-between">
          <span className="text-[15px]">Whole system</span>
          {master === null ? (
            <span className="text-sm text-ink-3">Checking…</span>
          ) : (
            <Pill tone={master && !silentSince ? "green" : "red"} dot>
              {!master ? "Paused" : silentSince ? "Not running" : "Running"}
            </Pill>
          )}
        </div>
        <AutomationSilent since={silentSince} />
        <a href="/switches" className={"btn w-full " + (master === false ? "btn-primary" : "btn-secondary")}>
          {master === false ? "Resume the system" : "Master switch"}
        </a>
        {/* The Google Sheet itself, opened outside the app (browser or Sheets app). */}
        <a href={DASHBOARD_URL} target="_blank" rel="noopener noreferrer" className="btn btn-secondary mt-2.5 w-full">
          Open the dashboard
        </a>
        <p className="mt-3 text-sm text-ink-3">Each elevator has its own switch on its profile.</p>
      </Glass>

      <RemovedList />

      <SectionLabel>Account</SectionLabel>
      <Button
        variant="secondary"
        full
        disabled={leaving}
        onClick={() => {
          setLeaving(true);
          void onLogout();
        }}
      >
        {leaving ? "Logging out…" : "Log out"}
      </Button>

      <p className="mt-6 text-center text-xs text-ink-3">
        Build <span className="font-mono">{buildSha}</span>
        {buildTime && <> · {new Date(buildTime).toLocaleString()}</>}
      </p>
    </Screen>
  );
}
