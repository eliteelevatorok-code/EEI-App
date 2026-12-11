import { useState } from "react";
import { postJson } from "@/lib/net";
import { type Elevator, type LifecycleStage } from "@/lib/data";
import { computePrice, formatPrice } from "@/lib/pricing";
import { FAST_ORDER, FAST_STEPS, fastStepForStage, fastWindow, nextFastStep, type FastStepKey } from "@/lib/fasttrack";
import { APRIL, isAmerican } from "@/lib/records";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button, CheckIcon, DueDot, Glass, InfoRow, List, Pill, Screen, SectionLabel, Title, Toggle, TopBar, buzz } from "@/components/ui";
import { DetailsEditor, FastTrackSheet, LifecycleEditor, SafetyEditor, TechEditor, fastInputs, lifecycleLooks, nextSteps, useNow, whenText } from "./ProfileEditors";
import { FolderSheet } from "./FolderPicker";
import { daysUntil, humanDate, inspectWhy, stage } from "./shared";

// One elevator's profile screen.

export function Profile({
  elevator,
  onChange,
  backLabel,
  onBack,
  onStartReport,
  onRemoved,
  onCopy,
  folders,
}: {
  elevator: Elevator;
  onChange: (e: Elevator) => void; // a saved edit — the app keeps it, so the profile is right after a report and back
  backLabel: string; // the tab this was opened from ("Today", "Elevators", "Money")
  onBack: () => void;
  onStartReport: () => void;
  onRemoved: () => void; // after archive — leave the profile; the list drops this elevator
  onCopy: () => void; // open New elevator prefilled from this one
  folders: string[]; // the folder names in use, for "Move to folder"
}) {
  const e = elevator;
  const [editing, setEditing] = useState<LifecycleStage | null>(null);
  const [lockedTap, setLockedTap] = useState(""); // a step that's set automatically, just tapped

  // This elevator's on/off switch. Pause and resume each ask once before saving.
  const swOn = e.active !== false;
  const [enteringSafety, setEnteringSafety] = useState(false);
  const [editingTech, setEditingTech] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [movingFolder, setMovingFolder] = useState(false);
  const [rmStep, setRmStep] = useState<null | "ask" | "confirm">(null);
  const [rmBusy, setRmBusy] = useState(false);
  const [rmErr, setRmErr] = useState("");
  // Fast track: each pre-visit step's own time (if set), and the next step that still needs one.
  const [fastStep, setFastStep] = useState<FastStepKey | null>(null);
  const fastTimes = e.fastTrack ?? {};
  const fastSet = FAST_ORDER.filter((k) => fastTimes[k]);
  const fastNext = nextFastStep(fastInputs(e), fastTimes);
  const now = useNow();
  const editingFast = editing ? fastStepForStage(editing.key) : undefined;
  const editingWin = editingFast ? fastWindow(fastInputs(e), { ...fastTimes, [editingFast]: undefined }, editingFast, now) : null;
  const steps = nextSteps(e, onStartReport, () => setEnteringSafety(true), () => setEditingDetails(true));
  const looks = lifecycleLooks(e);
  const [swStep, setSwStep] = useState<null | "pause" | "resume">(null);
  // "Quote and PO first" — the elevator's billing type (on = quote + PO before the
  // visit, off = invoice only). Each way asks once more before it saves.
  const quotePO = e.moneyPath !== "Invoice only";
  const [qpStep, setQpStep] = useState<null | boolean>(null); // the value being confirmed
  const [qpBusy, setQpBusy] = useState(false);
  const [qpErr, setQpErr] = useState("");
  async function setQuotePO(next: boolean) {
    if (e.row == null) { setQpErr("This elevator has no saved row yet."); return; }
    setQpBusy(true);
    setQpErr("");
    try {
      await postJson("/api/switches", { target: "quotePO", row: e.row, okla: e.okla, on: next });
      buzz();
      onChange({ ...e, moneyPath: next ? "Quote to PO to invoice" : "Invoice only" });
      setQpStep(null);
    } catch (err) {
      setQpErr(err instanceof Error ? err.message : "Save failed");
    } finally {
      setQpBusy(false);
    }
  }
  const [swBusy, setSwBusy] = useState(false);
  const [swErr, setSwErr] = useState("");
  const closeSw = () => { setSwStep(null); setSwErr(""); };
  async function setSwitch(next: boolean) {
    if (e.row == null) { setSwErr("This elevator has no saved row yet."); return; }
    setSwBusy(true);
    setSwErr("");
    try {
      await postJson("/api/switches", { target: "elevator", row: e.row, okla: e.okla, on: next });
      buzz();
      onChange({ ...e, active: next });
      closeSw();
    } catch (err) {
      setSwErr(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSwBusy(false);
    }
  }

  return (
    <Screen bottomSpace>
      {editing && (
        <LifecycleEditor
          stage={editing}
          row={e.row}
          okla={e.okla}
          recordingInspection={stage(e, "visit") === "Inspected" || stage(e, "report") === "Sent"}
          fastAt={editingFast ? fastTimes[editingFast] : undefined}
          fastNote={editingWin && "none" in editingWin && !editingWin.done ? editingWin.none : undefined}
          onFastTrack={
            // Offered once the step can take a time (or already has one).
            editingFast && (fastTimes[editingFast] || (editingWin && "min" in editingWin))
              ? () => {
                  setFastStep(editingFast);
                  setEditing(null);
                }
              : undefined
          }
          onClose={() => setEditing(null)}
          onSaved={(value) => {
            onChange({ ...e, lifecycle: e.lifecycle.map((s) => (s.key === editing.key ? { ...s, value } : s)) });
            setEditing(null);
          }}
        />
      )}

      <TopBar back={{ label: backLabel, onClick: onBack }} />
      <Title eyebrow={<span className="font-mono">OK #{e.okla}</span>}>{e.building}</Title>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Pill tone={swOn ? "green" : "red"} dot>
          {swOn ? "Running" : "Paused"}
        </Pill>
        <Pill>Due {e.due || "—"}</Pill>
        <DueDot days={daysUntil(e.due)} fallback="" />
      </div>
      <Button full variant="secondary" onClick={() => setEditingDetails(true)} className="mt-4">
        Edit details
      </Button>
      <Button full variant="secondary" onClick={onCopy} className="mt-2.5">
        Copy to new elevator
      </Button>

      {/* What to do next — where a tapped phone alert lands you */}
      {steps.length > 0 && (
        <div className="mt-6 flex flex-col gap-3">
          {steps.map((s) => (
            <Glass pad key={s.title} className="ring-2 ring-accent/25">
              <div className="text-sm font-medium text-accent-ink">Next step</div>
              <div className="mt-0.5 text-lg font-bold tracking-tight">{s.title}</div>
              <p className="mt-1 text-[15px] text-ink-2">{s.text}</p>
              {s.actions.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2.5">
                  {s.actions.map((a, i) =>
                    a.href ? (
                      <a key={a.label} href={a.href} className={"btn min-w-[8rem] flex-1 " + (i === 0 ? "btn-primary" : "btn-secondary")}>
                        {a.label}
                      </a>
                    ) : (
                      <Button key={a.label} variant={i === 0 ? "primary" : "secondary"} className="min-w-[8rem] flex-1" onClick={a.onClick}>
                        {a.label}
                      </Button>
                    ),
                  )}
                </div>
              )}
            </Glass>
          ))}
        </div>
      )}
      {!steps.some((s) => s.startsReport) &&
        (inspectWhy(e) === null ? (
          <Button full variant={steps.length ? "secondary" : "primary"} onClick={onStartReport} className="mt-4">
            Start inspection
          </Button>
        ) : (
          <>
            <Button full variant="secondary" disabled className="mt-4">
              Start inspection
            </Button>
            <p className="mt-1.5 px-1 text-sm text-ink-3">
              {inspectWhy(e) === "no visit is booked"
                ? "This opens once a visit is booked."
                : inspectWhy(e) === "this visit's report has already been sent"
                  ? "A report for this visit has already been sent. A new inspection opens when next year's cycle starts."
                  : `This can't start yet — ${inspectWhy(e)}.`}
            </p>
          </>
        ))}
      {/* The newest finished report, in Google Drive (only once there is one). */}
      {e.lastReport && (
        <a href={e.lastReport} target="_blank" rel="noopener noreferrer" className="btn btn-secondary mt-2.5 w-full">
          Last report
        </a>
      )}
      {/* The dashboard's Notes — including each finished report's field notes. */}
      {e.notes?.trim() && (
        <Glass pad className="mt-2.5">
          <div className="text-sm font-medium text-ink-2">Notes</div>
          <p className="mt-1 whitespace-pre-wrap text-[15px] leading-snug">{e.notes.trim()}</p>
        </Glass>
      )}

      {/* Fast track: the steps already set (tap one to change or cancel it), and a
          shortcut to the next step that still needs a time. Each step can also be
          set from its own line in the Customer lifecycle list below. */}
      {fastSet.length > 0 && (
        <Glass pad className="mt-2.5">
          <div className="text-sm font-medium text-accent-ink">Fast track set</div>
          <div className="mt-1 flex flex-col">
            {fastSet.map((k) => (
              <button key={k} onClick={() => setFastStep(k)} className="flex justify-between gap-3 py-1.5 text-left text-[15px]">
                <span>{FAST_STEPS[k].label}</span>
                <span className="text-ink-2">{whenText(fastTimes[k]!)}</span>
              </button>
            ))}
          </div>
          <p className="mt-1 text-sm text-ink-3">Each goes within 15 minutes of its time, any hour. Tap one to change it.</p>
        </Glass>
      )}
      {"step" in fastNext ? (
        <Button full variant="secondary" onClick={() => setFastStep(fastNext.step)} className="mt-2.5">
          {fastSet.length ? `Fast track next: ${FAST_STEPS[fastNext.step].label}` : "Access fast track"}
        </Button>
      ) : (
        fastNext.none &&
        stage(e, "visit") !== "Inspected" && <p className="mt-2.5 px-1 text-sm text-ink-3">Fast track: {fastNext.none}</p>
      )}
      {fastStep && (
        <FastTrackSheet
          elevator={e}
          step={fastStep}
          onClose={() => setFastStep(null)}
          onSaved={(ft) => {
            onChange({ ...e, fastTrack: ft });
            setFastStep(null);
          }}
        />
      )}

      <SectionLabel>Customer lifecycle</SectionLabel>
      <Glass className="px-4 py-1.5">
        {e.lifecycle.filter((s) => looks.has(s.key)).map((s) => {
          const { look: state, note } = looks.get(s.key)!;
          const fk = fastStepForStage(s.key);
          const ft = fk ? fastTimes[fk] : undefined;
          return (
            <button
              key={s.key}
              onClick={() => {
                if (s.locked) return setLockedTap(s.label);
                setLockedTap("");
                setEditing(s);
              }}
              aria-label={`${s.label}: ${note || s.value || "not yet"}${s.locked ? " (set automatically)" : " — tap to change"}`}
              className={"tl-step " + state}
            >
              <span className="tl-node">{state === "tl-done" && <CheckIcon />}</span>
              <span className={"flex-1 text-[15px] " + (state === "tl-todo" ? "text-ink-3" : "")}>{s.label}</span>
              <span className="text-right text-[13px] text-ink-2">
                {note}
                {ft && <span className="block text-accent-ink">Fast track {whenText(ft)}</span>}
              </span>
            </button>
          );
        })}
      </Glass>
      {lockedTap && (
        <p className="mt-2 px-1 text-sm font-semibold text-accent-ink" role="status">
          {lockedTap === "Next year set up"
            ? "Next year set up happens automatically after a payment — there's nothing to change by hand."
            : `${lockedTap} is set automatically once the finished report has been emailed — there's nothing to change by hand.`}
        </p>
      )}
      <p className="mt-2 px-1 text-sm text-ink-3">
        Green check = done · green ring = waiting on someone · gray = not yet. Tap a step to change it — you&apos;ll confirm before it saves. Report and Next year set up are set automatically.
      </p>

      <SectionLabel>Safety test</SectionLabel>
      <List>
        <div className="row justify-between">
          <div className="min-w-0">
            <div className="text-[15px]">
              {e.safetyTest === "Yes"
                ? `Passed${e.safetyTestDate ? ` on ${humanDate(e.safetyTestDate)}` : ""}`
                : e.safetyTest === "No"
                  ? "No passing test in the last 12 months"
                  : "Not answered yet"}
            </div>
            <div className="text-sm text-ink-3">
              {isAmerican(e.maintCo) ? "Asked of American Elevator" : "Asked of the customer"} · or call {APRIL.name}{" "}
              {APRIL.phone}
            </div>
          </div>
          <Button variant="soft" className="shrink-0 px-4 py-2.5 text-sm" onClick={() => setEnteringSafety(true)}>
            {e.safetyTest ? "Change" : "Enter"}
          </Button>
        </div>
      </List>
      {enteringSafety && (
        <SafetyEditor
          elevator={e}
          onClose={() => setEnteringSafety(false)}
          onSaved={(next) => {
            onChange(next);
            setEnteringSafety(false);
          }}
        />
      )}

      <SectionLabel>This elevator</SectionLabel>
      <List>
        <div className="row justify-between">
          <div>
            <div className="text-[15px]">Automatic steps</div>
            <div className="text-sm text-ink-3">
              {swOn ? "Emails, invoice and payment steps run" : "Paused — nothing automatic runs"}
            </div>
          </div>
          <Toggle label="Automatic steps" on={swOn} onClick={() => setSwStep(swOn ? "pause" : "resume")} />
        </div>
        <div className="row justify-between">
          <div>
            <div className="text-[15px]">Quote and PO first</div>
            <div className="text-sm text-ink-3">
              {quotePO ? "Price quote email and purchase order before the visit" : "Invoice only — no quote or PO"}
            </div>
          </div>
          <Toggle label="Quote and PO first" on={quotePO} onClick={() => { setQpErr(""); setQpStep(!quotePO); }} />
        </div>
      </List>
      {qpStep !== null && (
        <ConfirmDialog
          title={qpStep ? `Quote and PO for ${e.building}?` : `Make ${e.building} invoice only?`}
          confirmLabel={qpStep ? "Turn on" : "Make invoice only"}
          busyLabel="Saving…"
          busy={qpBusy}
          error={qpErr}
          onCancel={() => setQpStep(null)}
          onConfirm={() => setQuotePO(qpStep)}
        >
          {qpStep
            ? "The price quote email and the purchase order step come back for this elevator."
            : "The price quote email and the purchase order step go away for this elevator — it's billed after the visit."}
        </ConfirmDialog>
      )}
      {swErr && !swStep && <p className="mt-2 px-1 text-sm font-semibold text-danger">{swErr}</p>}

      {/* Pause and resume each ask once, in the same words the toggle uses. */}
      {swStep === "pause" && (
        <ConfirmDialog
          danger
          title={`Pause ${e.building}?`}
          confirmLabel="Pause it"
          busyLabel="Pausing…"
          busy={swBusy}
          error={swErr}
          onCancel={closeSw}
          onConfirm={() => setSwitch(false)}
        >
          Automatic emails, invoice, and payment steps stop for this elevator until you switch it back on.
        </ConfirmDialog>
      )}
      {swStep === "resume" && (
        <ConfirmDialog
          title={`Resume ${e.building}?`}
          confirmLabel="Resume"
          busyLabel="Resuming…"
          busy={swBusy}
          error={swErr}
          onCancel={closeSw}
          onConfirm={() => setSwitch(true)}
        >
          Automatic steps start running again for this elevator.
        </ConfirmDialog>
      )}

      <SectionLabel>Customer</SectionLabel>
      <List>
        <InfoRow label="Account">{e.account || "—"}</InfoRow>
        <InfoRow label="Contact">{e.contact || "—"}</InfoRow>
        <InfoRow label="Phone">{e.phone ? <a className="text-accent-ink" href={`tel:${e.phone}`}>{e.phone}</a> : "—"}</InfoRow>
        <InfoRow label="Email">{e.email ? <a className="text-accent-ink" href={`mailto:${e.email}`}>{e.email}</a> : "—"}</InfoRow>
      </List>

      <SectionLabel>Folder</SectionLabel>
      <List>
        <div className="row justify-between">
          <div className="min-w-0">
            <div className="truncate text-[15px]">{e.folder?.trim() || "No folder"}</div>
            <div className="text-sm text-ink-3">Folders sort the Elevators list</div>
          </div>
          <Button variant="soft" className="shrink-0 px-4 py-2.5 text-sm" onClick={() => setMovingFolder(true)}>
            Move
          </Button>
        </div>
      </List>
      {movingFolder && (
        <FolderSheet
          elevator={e}
          folders={folders}
          onClose={() => setMovingFolder(false)}
          onSaved={(next) => {
            onChange(next);
            setMovingFolder(false);
          }}
        />
      )}

      <SectionLabel>Maintenance company</SectionLabel>
      <List>
        <InfoRow label="Company">{e.maintCo || "—"}</InfoRow>
        <InfoRow label="Contact">{e.maintContact || "—"}</InfoRow>
        <InfoRow label="Phone">{e.maintPhone ? <a className="text-accent-ink" href={`tel:${e.maintPhone}`}>{e.maintPhone}</a> : "—"}</InfoRow>
        <InfoRow label="Email">{e.maintEmail ? <a className="text-accent-ink" href={`mailto:${e.maintEmail}`}>{e.maintEmail}</a> : "—"}</InfoRow>
      </List>

      <SectionLabel>Details</SectionLabel>
      <List>
        <InfoRow label="City">{[e.city, e.area].filter(Boolean).join(" · ") || "—"}</InfoRow>
        <InfoRow label="Type">{[e.type, e.floors ? `${e.floors} floors` : ""].filter(Boolean).join(" · ") || "—"}</InfoRow>
        <InfoRow label="Cycle">{e.cycle === "Res" ? "Residential" : `Every ${e.cycle === "1" ? "year" : `${e.cycle} years`}`}</InfoRow>
        <InfoRow label="Price">{e.price || formatPrice(computePrice(e.type, e.floors))}</InfoRow>
        <InfoRow label="Money path">{e.moneyPath || "—"}</InfoRow>
        <InfoRow label="PO #">{e.poNumber || "—"}</InfoRow>
      </List>

      <SectionLabel>For the state form</SectionLabel>
      <List>
        {(() => {
          const filled = e.carried.filter((c) => c.value);
          const missing = e.carried.length - filled.length;
          return (
            <div className="row justify-between">
              <div className="min-w-0">
                <div className="text-[15px]">
                  {filled.length ? filled.slice(0, 2).map((c) => `${c.label} ${c.value}`).join(" · ") : "Nothing filled in yet"}
                </div>
                <div className="text-sm text-ink-3">
                  {missing ? `${missing} of ${e.carried.length} details still blank on the report` : "All details filled in"}
                </div>
              </div>
              <Button variant="soft" className="shrink-0 px-4 py-2.5 text-sm" onClick={() => setEditingTech(true)}>
                Edit
              </Button>
            </div>
          );
        })()}
      </List>
      {editingTech && (
        <TechEditor
          elevator={e}
          onClose={() => setEditingTech(false)}
          onSaved={(next) => {
            onChange(next);
            setEditingTech(false);
          }}
        />
      )}
      {editingDetails && (
        <DetailsEditor
          elevator={e}
          onClose={() => setEditingDetails(false)}
          onSaved={(next) => {
            onChange(next);
            setEditingDetails(false);
          }}
        />
      )}

      <SectionLabel>Remove</SectionLabel>
      <p className="mb-3 text-sm text-ink-3">
        Takes this elevator off the list and parks it on the Removed tab in Settings. You can put it back later — it isn&apos;t deleted for good.
      </p>
      <Button variant="danger" full onClick={() => { setRmErr(""); setRmStep("ask"); }}>
        Remove this elevator
      </Button>
      {rmStep === "ask" && (
        <ConfirmDialog
          danger
          title={`Remove ${e.building}?`}
          confirmLabel="Continue"
          onCancel={() => setRmStep(null)}
          onConfirm={() => setRmStep("confirm")}
        >
          OK# {e.okla} comes off Today, Elevators, and Money. You&apos;ll confirm once more.
        </ConfirmDialog>
      )}
      {rmStep === "confirm" && (
        <ConfirmDialog
          danger
          title="Confirm remove"
          confirmLabel="Remove it"
          busyLabel="Removing…"
          busy={rmBusy}
          error={rmErr}
          onCancel={() => { if (!rmBusy) setRmStep(null); }}
          onConfirm={async () => {
            setRmBusy(true);
            setRmErr("");
            try {
              await postJson("/api/elevators/remove", { row: e.row, okla: e.okla, confirm: "REMOVE" });
              buzz();
              onRemoved();
            } catch (err) {
              setRmErr(err instanceof Error ? err.message : "Couldn't remove it.");
              setRmBusy(false);
            }
          }}
        >
          Move <span className="font-semibold text-ink">{e.building}</span> (OK# {e.okla}) to the Removed tab now? You can restore it from Settings.
        </ConfirmDialog>
      )}
    </Screen>
  );
}
