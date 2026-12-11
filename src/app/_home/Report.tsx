import { useEffect, useMemo, useRef, useState } from "react";
import { patchElevator, refreshRoster } from "@/lib/roster-store";
import { call } from "@/lib/net";
import { CERT_ISSUE, CONDITIONS, CYCLES, INSPECTION_TYPES, type AddedViolation, type Elevator } from "@/lib/data";
import { STEPS, parseViolation } from "@/lib/violations";
import { rankMostUsed } from "@/lib/violationRank";
import { FORM_BASICS, missingForForm } from "@/lib/tech";
import { formLines } from "@/lib/formLines";
import { monthYearProblem, noCertificate, noDueDate, typeMonthYear } from "@/lib/reportRules";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button, Chips, DueDot, Field, Glass, InfoRow, List, Pill, Screen, SectionLabel, Sheet, Title, TopBar, buzz } from "@/components/ui";
import { MissingDetailsSheet } from "./ProfileEditors";
import { TEMP_CERT, type ReportDraft, daysUntil, draftKey, freshReport, loadDraft } from "./shared";

// The inspection report screen.

type Pane = "most" | "step";

function ViolationItem({ raw, picked, count, onToggle }: { raw: string; picked: boolean; count?: number; onToggle: (raw: string) => void }) {
  const p = parseViolation(raw);
  return (
    <button onClick={() => onToggle(raw)} className={"tile p-3.5 text-left text-[15px] " + (picked ? "tile-on" : "")}>
      <div className="flex items-start justify-between gap-2">
        <span>{p.text}</span>
        {picked && <span className="shrink-0 text-xs font-semibold text-accent-ink">Added</span>}
      </div>
      <div className="mt-1 flex items-baseline justify-between gap-2">
        {p.code ? <code className="font-mono text-xs text-ink-3">{p.code}</code> : <span />}
        {count ? <span className="shrink-0 text-xs text-ink-3">used {count}×</span> : null}
      </div>
    </button>
  );
}

// The violation picker. Opens on "Most used" (what Robert has put on filed
// reports before, most often first); a swipe left, or the second tab, shows
// "By step" — every item under its STEP I–V heading. Searching looks across
// every item and shows one results list.
function ViolationSheet({
  addedRaws,
  onToggle,
  onClose,
}: {
  addedRaws: Set<string>;
  onToggle: (raw: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const [pane, setPane] = useState<Pane>("most");
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const track = useRef<HTMLDivElement>(null);
  // Clearing a search brings the two panes back; put the one he was on back in view.
  const searching = !!query;
  useEffect(() => {
    const el = track.current;
    if (!searching && el && pane === "step") el.scrollLeft = el.clientWidth;
    // Only when the search is cleared.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching]);

  useEffect(() => {
    let live = true;
    call("/api/violations/usage")
      .then(async (res) => (res.ok ? ((await res.json()) as { counts?: Record<string, number> }).counts ?? {} : {}))
      .catch(() => ({}))
      .then((c) => live && setCounts(c));
    return () => {
      live = false;
    };
  }, []);

  const mostUsed = useMemo(() => rankMostUsed(counts ?? {}), [counts]);
  // Grouped under each step's heading, in Robert's order. Searching looks across
  // every step; a step with no match is left out.
  const groups = STEPS.map((s) => ({ ...s, items: s.items.filter((v) => !query || v.toLowerCase().includes(query)) })).filter(
    (s) => s.items.length > 0,
  );

  function goTo(p: Pane) {
    setPane(p);
    const el = track.current;
    if (el) el.scrollTo({ left: p === "most" ? 0 : el.clientWidth, behavior: "smooth" });
  }
  // Keep the tabs in step with a swipe.
  function onSwipe() {
    const el = track.current;
    if (!el || !el.clientWidth) return;
    const p: Pane = el.scrollLeft > el.clientWidth / 2 ? "step" : "most";
    if (p !== pane) setPane(p);
  }

  const item = (raw: string, count?: number) => (
    <ViolationItem key={raw} raw={raw} picked={addedRaws.has(raw)} count={count} onToggle={onToggle} />
  );
  const byStep = (
    <>
      {groups.map((g) => (
        <section key={g.step}>
          <p className="my-3 rounded-control bg-fill p-3 text-sm leading-relaxed text-ink-2">
            <span className="font-semibold text-ink">{g.step}</span> — {g.description}
          </p>
          <div className="flex flex-col gap-2">{g.items.map((raw) => item(raw))}</div>
        </section>
      ))}
    </>
  );

  return (
    <Sheet onClose={onClose}>
      <div className="sheet-header">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-[21px] font-bold tracking-tight">Violation list</h3>
          <Button variant="quiet" onClick={onClose} className="text-base">
            Done
          </Button>
        </div>
        <input className="input" placeholder="Search the list" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        {!query && (
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-full bg-fill p-1" role="tablist" aria-label="How to show the list">
            {(
              [
                ["most", "Most used"],
                ["step", "By step"],
              ] as [Pane, string][]
            ).map(([p, label]) => (
              <button
                key={p}
                role="tab"
                aria-selected={pane === p}
                onClick={() => goTo(p)}
                className={
                  "min-h-10 rounded-full text-[15px] font-semibold transition-colors " +
                  (pane === p ? "bg-white text-ink shadow-sm" : "text-ink-2")
                }
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {query ? (
        <>
          {groups.length === 0 && <p className="my-3 text-sm text-ink-2">Nothing on the list matches.</p>}
          {byStep}
        </>
      ) : (
        <div
          ref={track}
          onScroll={onSwipe}
          className="-mx-1 flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <div className="w-full shrink-0 snap-start snap-always" role="tabpanel" aria-label="Most used">
            {counts === null ? (
              <p className="my-6 text-center text-sm text-ink-3">Loading…</p>
            ) : mostUsed.length === 0 ? (
              <div className="my-8 flex flex-col items-center gap-4 text-center">
                <p className="text-[15px] text-ink-2">Violations you use will show up here</p>
                <Button variant="secondary" onClick={() => goTo("step")}>
                  See all by step
                </Button>
              </div>
            ) : (
              <div className="mt-3 flex flex-col gap-2">{mostUsed.map((m) => item(m.raw, m.count))}</div>
            )}
          </div>
          <div className="w-full shrink-0 snap-start snap-always" role="tabpanel" aria-label="By step">
            {byStep}
          </div>
        </div>
      )}
    </Sheet>
  );
}


export function Report({
  elevator,
  onBack,
  onDone,
}: {
  elevator: Elevator;
  onBack: () => void;
  onDone: () => void; // after finishing: back to the main screen
}) {
  // Start from a draft saved earlier on this phone, if there is one.
  const [saved] = useState(() => loadDraft(elevator.okla));
  const [start] = useState<ReportDraft>(() => saved ?? freshReport(elevator));
  const [r, setR] = useState<ReportDraft>(start);
  const [sheet, setSheet] = useState(false);
  const [status, setStatus] = useState(saved ? "Picked up the draft you saved on this phone." : "");
  const [busy, setBusy] = useState(false);
  // Once Finish has worked: where to view the report (its Drive page; the PDF
  // itself only if Drive failed). Finish can't be tapped again after this.
  const [finished, setFinished] = useState<{ view: string } | null>(null);

  const set = <K extends keyof ReportDraft,>(k: K, v: ReportDraft[K]) => setR((p) => ({ ...p, [k]: v }));
  // A temporary certificate means no certificate is issued (as on Robert's own
  // reports), so picking one sets the other. Red Tag / Scrapped / Inactive means
  // no certificate of either kind, so picking a certificate clears that condition
  // (to be picked again) — only one of fail or pass can be on (Robert, 2026-10-28).
  const clearFailed = (c: string) => (noCertificate(c) ? "" : c);
  function pickCert(v: string) {
    setR((p) => ({ ...p, certIssue: v, tempCert: v === "Yes" ? "No" : p.tempCert, condition: v === "Yes" ? clearFailed(p.condition) : p.condition }));
  }
  function pickTemp(v: string) {
    setR((p) => ({ ...p, tempCert: v, certIssue: v === "No" ? p.certIssue : "No", condition: v === "No" ? p.condition : clearFailed(p.condition) }));
  }
  // The elevator's details the state form needs that are still blank (see
  // missingForForm in lib/tech.ts) — filled in right here, saved to the dashboard.
  const needDetails = missingForForm(elevator, elevator.carried);
  const [fillDetails, setFillDetails] = useState(false);
  // Every answer is kept on this phone as it's typed, so a reload (or the app
  // closing) never loses it. Cleared once the report is finished and saved.
  // Nothing is kept until something is typed: an opened-and-closed report must
  // not leave a stale draft that hides answers entered since (e.g. the safety test).
  useEffect(() => {
    if (finished || r === start) return;
    try {
      localStorage.setItem(draftKey(elevator.okla), JSON.stringify(r));
    } catch {
      /* storage may be unavailable */
    }
  }, [r, start, finished, elevator.okla]);
  // "No adverse conditions" = no violations: picking it removes any (after asking
  // once if there are some), and violations can't be added while it's picked.
  const noAdverse = r.condition === "No adverse conditions";
  const [confirmClear, setConfirmClear] = useState(false);
  function pickCondition(v: string) {
    if (v === "No adverse conditions" && r.added.length > 0) setConfirmClear(true);
    // Red Tag / Scrapped / Inactive: no certificate of either kind.
    else if (noCertificate(v)) setR((p) => ({ ...p, condition: v, certIssue: "No", tempCert: "No" }));
    else set("condition", v);
  }

  const addedRaws = useMemo(() => new Set(r.added.map((a) => a.raw)), [r.added]);
  const tally = useMemo(
    () => ({
      V: r.added.length,
      R: (r.recommendations ?? []).length,
      C: (r.comments ?? []).length,
    }),
    [r.added, r.recommendations, r.comments],
  );

  function toggleViolation(raw: string) {
    setR((p) => {
      if (p.added.some((a) => a.raw === raw)) {
        return { ...p, added: p.added.filter((a) => a.raw !== raw) };
      }
      const parsed = parseViolation(raw);
      return {
        ...p,
        added: [...p.added, { raw, kind: "V", violation: parsed.text, comment: "" }],
      };
    });
  }

  // A typed recommendation or comment: { kind, index } — index -1 = a new one.
  const [noteEdit, setNoteEdit] = useState<{ kind: "R" | "C"; index: number } | null>(null);
  const noteList = (k: "R" | "C") => (k === "R" ? (r.recommendations ?? []) : (r.comments ?? []));
  function saveNote(k: "R" | "C", index: number, text: string | null) {
    setR((p) => {
      const list = [...(k === "R" ? (p.recommendations ?? []) : (p.comments ?? []))];
      if (text === null) list.splice(index, 1);
      else if (index < 0) list.push(text);
      else list[index] = text;
      return k === "R" ? { ...p, recommendations: list } : { ...p, comments: list };
    });
    setNoteEdit(null);
  }
  // Lines the state form will get (it has 36): each violation, each violation's
  // comment, each recommendation, each comment — a long one takes more than one.
  const formLineCount = formLines(r).lines.length;

  function setLine(raw: string, patch: Partial<AddedViolation>) {
    setR((p) => ({
      ...p,
      added: p.added.map((a) => (a.raw === raw ? { ...a, ...patch } : a)),
    }));
  }

  // What Finish needs before it can build the report. Tapping Finish with any of
  // these empty marks each one red ("— needed") and scrolls to the first.
  // Test dates: the one-year test on every report except an inactive/scrapped
  // elevator; the five-year test only on cable (traction) elevators.
  const outOfService = r.condition === "Inactive" || r.condition === "Scrapped";
  const isCable = elevator.carried.find((c) => c.label === "Machine type")?.value === "Cable";
  const required: { key: string; label: string; empty: boolean }[] = [
    { key: "date", label: "Date inspected", empty: !r.date },
    { key: "inspType", label: "Inspection type", empty: !r.inspType },
    { key: "cycle", label: "Inspection cycle", empty: !r.cycle },
    { key: "test1", label: "One-year test", empty: !outOfService && !r.test1.trim() },
    { key: "test1", label: `One-year test (${monthYearProblem(r.test1)})`, empty: !!r.test1.trim() && !!monthYearProblem(r.test1) },
    { key: "test5", label: "Five-year test", empty: !outOfService && isCable && !r.test5.trim() },
    { key: "test5", label: `Five-year test (${monthYearProblem(r.test5)})`, empty: !!r.test5.trim() && !!monthYearProblem(r.test5) },
    { key: "certIssue", label: "Certificate issued", empty: !r.certIssue },
    { key: "condition", label: "Condition", empty: !r.condition },
    {
      key: "condition",
      label: `${r.condition} can't have a certificate`,
      empty: noCertificate(r.condition) && (r.certIssue === "Yes" || (!!r.tempCert && r.tempCert !== "No")),
    },
    { key: "violations", label: "At least one violation", empty: r.condition === "Violations found" && r.added.length === 0 },
    { key: "violations", label: "36 lines or fewer for the state form", empty: formLineCount > 36 },
    {
      key: "details",
      label: `${needDetails.length} elevator ${needDetails.length === 1 ? "detail" : "details"} for the state form`,
      empty: needDetails.length > 0,
    },
  ];
  const [showMissing, setShowMissing] = useState(false);
  const missing = new Set(showMissing ? required.filter((q) => q.empty).map((q) => q.key) : []);

  async function finalize() {
    const gaps = required.filter((q) => q.empty);
    if (gaps.length) {
      setShowMissing(true);
      setStatus(`Still needed: ${gaps.map((g) => g.label).join(", ")}.`);
      document.getElementById(`req-${gaps[0].key}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    setShowMissing(false);
    setBusy(true);
    setStatus("Building the report PDF…");
    try {
      const res = await call(
        "/api/finalize",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ elevator, report: r }) },
        120_000, // builds the PDF and saves it to Drive
      );
      if (!res.ok) {
        const e = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(e.error || `Server error ${res.status}`);
      }
      const writeback = res.headers.get("X-Writeback") || "";
      const drive = res.headers.get("X-Drive") || "";
      const driveLink = res.headers.get("X-Drive-Link") || "";
      // View it in Drive (it shows every filled-in box; a phone's raw PDF viewer
      // can show the boxes blank). The PDF itself only if Drive didn't save it.
      const blob = await res.blob();
      const allSaved = writeback === "ok" && drive === "ok";
      if (allSaved) setFinished({ view: driveLink || URL.createObjectURL(blob) });
      try {
        // Keep the answers on this phone unless EVERYTHING saved — so tapping
        // Finish again (after fixing the cause) doesn't mean typing it all again.
        if (allSaved) localStorage.removeItem(draftKey(elevator.okla));
        else localStorage.setItem(draftKey(elevator.okla), JSON.stringify(r));
      } catch {
        /* storage may be unavailable */
      }
      buzz();
      void refreshRoster(); // Visit → Inspected now shows on every tab
      setStatus(
        allSaved
          ? `Finished ${elevator.building}. The report goes to the customer and the state automatically.`
          : drive !== "ok"
            ? `Couldn't save the report to Google Drive, so it can't be emailed yet. Your answers are kept on this phone. ${
                /invalid_grant|unauthorized|401/i.test(drive)
                  ? "Open Settings → Connect Google Drive, then tap Finish again."
                  : "Tap Finish again in a minute."
              }`
            : `The report was saved, but the dashboard couldn't be updated. Your answers are kept on this phone — tap Finish again in a minute.`,
      );
    } catch (err) {
      setStatus("Couldn't build the PDF: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setBusy(false);
    }
  }
  // Keeps the draft on this phone only; reopening this elevator's report picks it back up.
  function saveForLater() {
    try {
      localStorage.setItem(draftKey(elevator.okla), JSON.stringify(r));
      buzz();
      setStatus(`Saved on this phone — reopen ${elevator.building}'s report to pick up where you left off.`);
    } catch {
      setStatus("Couldn't save on this phone (storage is unavailable).");
    }
  }

  return (
    <>
      {sheet && <ViolationSheet addedRaws={addedRaws} onToggle={toggleViolation} onClose={() => setSheet(false)} />}
      {fillDetails && (
        <MissingDetailsSheet
          elevator={elevator}
          need={needDetails.map((d) => d.key)}
          onClose={() => setFillDetails(false)}
          onSaved={(next) => {
            patchElevator(next); // the report (and profile) show it right away
            setFillDetails(false);
          }}
        />
      )}
      {noteEdit && (
        <NoteSheet
          kind={noteEdit.kind}
          initial={noteEdit.index >= 0 ? noteList(noteEdit.kind)[noteEdit.index] : ""}
          isNew={noteEdit.index < 0}
          onClose={() => setNoteEdit(null)}
          onSave={(t) => saveNote(noteEdit.kind, noteEdit.index, t)}
          onDelete={() => saveNote(noteEdit.kind, noteEdit.index, null)}
        />
      )}
      {confirmClear && (
        <ConfirmDialog
          danger
          title="No adverse conditions?"
          confirmLabel={`Remove ${tally.V} ${tally.V === 1 ? "violation" : "violations"}`}
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            setR((p) => ({ ...p, condition: "No adverse conditions", added: [] }));
            setConfirmClear(false);
          }}
        >
          This report has {tally.V} {tally.V === 1 ? "violation" : "violations"}. Picking &quot;No adverse conditions&quot; removes
          {tally.V === 1 ? " it" : " them"}.
        </ConfirmDialog>
      )}

      <Screen bottomSpace>
        <TopBar back={{ label: "Profile", onClick: onBack }} />
        <Title eyebrow={<>Inspection report · <span className="font-mono">OK #{elevator.okla}</span></>}>
          {elevator.building}
        </Title>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Pill>Due {elevator.due || "—"}</Pill>
          <DueDot days={daysUntil(elevator.due)} fallback="" />
        </div>

        <SectionLabel>This visit</SectionLabel>
        <Glass pad>
          <Field label="Date inspected" id="req-date" missing={missing.has("date")}>
            <input type="date" className="input" value={r.date} onChange={(e) => set("date", e.target.value)} />
          </Field>
          <Field label="Inspection type" id="req-inspType" missing={missing.has("inspType")}>
            <Chips options={INSPECTION_TYPES} value={r.inspType} onChange={(v) => set("inspType", v)} />
          </Field>
          <Field label="Inspection cycle" id="req-cycle" missing={missing.has("cycle")}>
            <Chips options={CYCLES} value={r.cycle} onChange={(v) => set("cycle", v)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="One-year test" id="req-test1" missing={missing.has("test1")}>
              <input className="input" placeholder="MM/YYYY" inputMode="numeric" maxLength={7} value={r.test1} onChange={(e) => set("test1", typeMonthYear(e.target.value))} />
            </Field>
            <Field label={isCable ? "Five-year test" : "Five-year test (cable only)"} id="req-test5" missing={missing.has("test5")}>
              <input className="input" placeholder="MM/YYYY" inputMode="numeric" maxLength={7} value={r.test5} onChange={(e) => set("test5", typeMonthYear(e.target.value))} />
            </Field>
          </div>
          <Field label="Certificate issued" id="req-certIssue" missing={missing.has("certIssue")}>
            <Chips options={CERT_ISSUE} value={r.certIssue} onChange={pickCert} />
          </Field>
          <Field label="Temporary certificate of operation">
            <Chips options={TEMP_CERT} value={r.tempCert || "No"} onChange={pickTemp} />
          </Field>
          <Field label="Condition" id="req-condition" missing={missing.has("condition")}>
            <Chips options={CONDITIONS} value={r.condition} onChange={pickCondition} />
            {noCertificate(r.condition) && (
              <p className="mt-2 text-sm text-ink-3">
                {r.condition}: no certificate{noDueDate(r.condition) ? ", and no next due date is set" : ""}.
              </p>
            )}
          </Field>
        </Glass>

        <SectionLabel>Findings</SectionLabel>
        <Glass pad className={missing.has("violations") ? "ring-2 ring-danger/50" : ""}>
          <div id="req-violations" className="scroll-mt-24" />
          {missing.has("violations") && r.added.length === 0 && (
            <p className="mb-3 text-sm font-semibold text-danger">&quot;Violations found&quot; is picked — add at least one violation.</p>
          )}
          {/* The three counters are the buttons: violations open the list; a
              recommendation or comment opens a box to type it in. */}
          <div className="grid grid-cols-3 gap-2.5">
            <Tally n={tally.V} label="Violations" tone="text-danger" onClick={() => setSheet(true)} disabled={noAdverse} />
            <Tally n={tally.R} label="Recommend" tone="text-warn" onClick={() => setNoteEdit({ kind: "R", index: -1 })} />
            <Tally n={tally.C} label="Comments" tone="text-ink-2" onClick={() => setNoteEdit({ kind: "C", index: -1 })} />
          </div>
          {noAdverse && (
            <p className="mt-2 text-center text-sm text-ink-3">
              &quot;No adverse conditions&quot; is picked — pick &quot;Violations found&quot; above to add violations.
            </p>
          )}
          {formLineCount > 36 && (
            <p className="mt-2 text-sm font-semibold text-danger">
              The state form has 36 lines — this report needs {formLineCount}. Remove or combine some.
            </p>
          )}

          {r.added.length > 0 && <div className="mt-5 text-sm font-medium text-ink-2">Violations</div>}
          <div className="mt-2 flex flex-col gap-3">
            {r.added.map((a) => (
              <div key={a.raw} className="finding">
                <div className="flex items-start gap-3 px-3.5 pt-3">
                  <p className="flex-1 text-[15px] leading-snug">{a.violation}</p>
                  <button onClick={() => toggleViolation(a.raw)} className="text-sm font-semibold text-danger">
                    Remove
                  </button>
                </div>
                <code className="block px-3.5 pb-2 pt-1 font-mono text-xs text-ink-3">{parseViolation(a.raw).code}</code>
                <textarea
                  className="w-full resize-none bg-fill px-3.5 py-2.5 text-[15px] outline-none placeholder:text-ink-3"
                  rows={2}
                  placeholder="Comment on this violation (optional)"
                  value={a.comment}
                  onChange={(e) => setLine(a.raw, { comment: e.target.value })}
                />
              </div>
            ))}
          </div>

          {(["R", "C"] as const).map((k) =>
            noteList(k).length > 0 ? (
              <div key={k}>
                <div className="mt-5 text-sm font-medium text-ink-2">{k === "R" ? "Recommendations" : "Comments"}</div>
                <div className="mt-2 flex flex-col gap-2.5">
                  {noteList(k).map((t, i) => (
                    <button
                      key={i}
                      onClick={() => setNoteEdit({ kind: k, index: i })}
                      className={"finding finding-" + k + " px-3.5 py-3 text-left text-[15px] leading-snug"}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            ) : null,
          )}
          {r.added.length + tally.R + tally.C === 0 && (
            <p className="mt-4 text-center text-sm text-ink-3">None added yet — tap a counter above.</p>
          )}
        </Glass>

        <SectionLabel>Field notes</SectionLabel>
        <Glass pad>
          <Field label="Anything to fix on the computer later (saved to the elevator's notes, not printed on the report)">
            <textarea
              className="input min-h-24 resize-y"
              placeholder="Owner changed hands, serial on file is wrong, new gate code…"
              value={r.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </Field>
        </Glass>

        <SectionLabel>Carried over</SectionLabel>
        <div id="req-details" className="scroll-mt-24" />
        {needDetails.length > 0 && (
          <Glass pad className={"mb-3 " + (missing.has("details") ? "ring-2 ring-danger/50" : "")}>
            <p className={"text-[15px] font-semibold " + (missing.has("details") ? "text-danger" : "")}>
              {needDetails.length} {needDetails.length === 1 ? "detail is" : "details are"} still blank for the state form
            </p>
            <p className="mt-1 text-sm text-ink-3">{needDetails.map((d) => d.label).join(", ")}</p>
            <Button full className="mt-3" onClick={() => setFillDetails(true)}>
              Fill them in
            </Button>
          </Glass>
        )}
        <List>
          {FORM_BASICS.map((b) => (
            <InfoRow key={b.key} label={b.label}>
              {elevator[b.key] || <span className={missing.has("details") ? "font-semibold text-danger" : ""}>— needed</span>}
            </InfoRow>
          ))}
          {elevator.carried.map((f) => (
            <InfoRow key={f.label} label={f.label}>
              {f.value ||
                (needDetails.some((d) => d.label === f.label) ? (
                  <span className={missing.has("details") ? "font-semibold text-danger" : ""}>— needed</span>
                ) : (
                  "—"
                ))}
            </InfoRow>
          ))}
        </List>
        <p className="mt-2 px-1 text-sm text-ink-3">
          Saved with the elevator, so every report has them. To change a filled-in one, go back to the elevator&apos;s
          profile → For the state form → Edit.
        </p>
      </Screen>

      {/* floating action bar */}
      <div className="floating-bar glass-strong">
        {status && <p className="px-2 pb-2 pt-1 text-[13px] text-ink-2">{status}</p>}
        {finished ? (
          <div className="flex gap-2.5">
            <a href={finished.view} target="_blank" rel="noopener noreferrer" className="btn btn-secondary flex-1">
              View report
            </a>
            <Button onClick={onDone} className="flex-1">
              Done
            </Button>
          </div>
        ) : (
          <div className="flex gap-2.5">
            <Button variant="secondary" onClick={saveForLater} disabled={busy} className="flex-1">
              Save for later
            </Button>
            <Button onClick={finalize} disabled={busy} className="flex-1">
              {busy ? "Working…" : "Finish report"}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

function Tally({ n, label, tone, onClick, disabled }: { n: number; label: string; tone: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="rounded-control bg-fill py-2.5 text-center transition-transform active:scale-95 disabled:opacity-40"
      aria-label={`${label}: ${n} — tap to add`}
    >
      <div className={"text-2xl font-bold tabular-nums tracking-tight " + tone}>{n}</div>
      <div className="text-xs text-ink-2">{label}</div>
      <div className="mt-0.5 text-[11px] font-semibold text-accent-ink">+ Add</div>
    </button>
  );
}

// Type a recommendation or comment for the report (it prints as its own line on
// the state form). Tapping an existing one reopens it to change or delete.
function NoteSheet({
  kind,
  initial,
  isNew,
  onClose,
  onSave,
  onDelete,
}: {
  kind: "R" | "C";
  initial: string;
  isNew: boolean;
  onClose: () => void;
  onSave: (text: string) => void;
  onDelete: () => void;
}) {
  const [text, setText] = useState(initial);
  const what = kind === "R" ? "recommendation" : "comment";
  return (
    <Sheet onClose={onClose}>
      <h3 className="text-[21px] font-bold tracking-tight">{isNew ? `Add a ${what}` : `Change ${what}`}</h3>
      <textarea
        className="input mt-4 min-h-28 resize-y"
        placeholder={kind === "R" ? "e.g. Replace worn hoist ropes within the year" : "e.g. Machine room was clean and well lit"}
        value={text}
        maxLength={300}
        onChange={(e) => setText(e.target.value)}
        autoFocus
      />
      <div className="mt-5 flex flex-col gap-2.5">
        <Button full onClick={() => onSave(text.trim())} disabled={!text.trim()}>
          Save
        </Button>
        {!isNew && (
          <Button variant="secondary" full onClick={onDelete}>
            Delete it
          </Button>
        )}
        <Button variant="secondary" full onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Sheet>
  );
}
