import { useState } from "react";
import { refreshRoster } from "@/lib/roster-store";
import { postJson } from "@/lib/net";
import { type Elevator } from "@/lib/data";
import { computeCycle, computePrice, formatPrice } from "@/lib/pricing";
import { DEVICE_TYPE_CODE, ENTITY_TYPE_CODE, MACHINE_TYPE_CODE } from "@/lib/formCodes";
import { TECH, TECH_KEYS, type TechKey, type TechKind } from "@/lib/tech";
import { Button, Chips, Field, Glass, Screen, SectionLabel, Title, TopBar, buzz } from "@/components/ui";

// The "New elevator" screen.

const NEW_TYPES = [
  "Elevator (Traction)",
  "Elevator (Hydraulic)",
  "Escalator",
  "Moving Walk",
  "Wheelchair/Platform Lift",
];
const MONEY_PATHS = ["Quote to PO to invoice", "Invoice only"];
// The state form's radio choices — one shared list with the PDF filler.
const DEVICE_TYPES = Object.keys(DEVICE_TYPE_CODE);
const MACHINE_TYPES = Object.keys(MACHINE_TYPE_CODE);
const ENTITY_TYPES = Object.keys(ENTITY_TYPE_CODE);

type NewForm = {
  // dashboard row (cols A..R)
  okla: string; building: string; account: string; type: string; floors: string; cycle: string; due: string;
  city: string; area: string; contact: string; email: string; phone: string;
  maintCo: string; maintContact: string; maintEmail: string; maintPhone: string;
  price: string; moneyPath: string;
} & Record<TechKey, string>; // + the state-form details (saved on the dashboard, AQ–BK)
const BLANK_FORM: NewForm = {
  okla: "", building: "", account: "", type: "", floors: "", cycle: "", due: "",
  city: "", area: "", contact: "", email: "", phone: "",
  maintCo: "", maintContact: "", maintEmail: "", maintPhone: "", price: "", moneyPath: "",
  ...(Object.fromEntries(TECH_KEYS.map((k) => [k, ""])) as Record<TechKey, string>),
};

// The details list the report screen shows (and the PDF filler reads).
export function carriedFromForm(f: Record<TechKey, string>): { label: string; value: string }[] {
  return TECH.map((t) => ({ label: t.label, value: f[t.key] ?? "" }));
}

// Module-level so it isn't recreated each render (which would drop input focus).
export function TextRow({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <Field label={label}>
      <input className="input" type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

// The state-form details (serial, permit, owner, …) as input boxes / choices —
// the same set on "New elevator" and on the profile's "For the state form" editor.
export function TechFields({
  values,
  onChange,
  only,
}: {
  values: Record<TechKey, string>;
  onChange: (k: TechKey, v: string) => void;
  only?: TechKey[]; // just these (the report screen's missing ones)
}) {
  const choices: Partial<Record<TechKind, string[]>> = { device: DEVICE_TYPES, machine: MACHINE_TYPES, entity: ENTITY_TYPES };
  return (
    <>
      {TECH.filter((t) => !only || only.includes(t.key)).map((t) =>
        choices[t.kind] ? (
          <Field key={t.key} label={t.label}>
            <Chips options={choices[t.kind]!} value={values[t.key]} onChange={(v) => onChange(t.key, v)} />
          </Field>
        ) : (
          <TextRow key={t.key} label={t.label} value={values[t.key]} placeholder={t.hint} onChange={(v) => onChange(t.key, v)} />
        ),
      )}
    </>
  );
}

export function NewElevator({ onBack, onCreated }: { onBack: () => void; onCreated: (e: Elevator) => void }) {
  const [f, setF] = useState<NewForm>(BLANK_FORM);
  const [annual, setAnnual] = useState(false); // hospital/nursing-home/mobility exception
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = <K extends keyof NewForm>(k: K, v: string) => setF((p) => ({ ...p, [k]: v }));
  const ready = f.okla.trim() && f.building.trim() && f.account.trim();
  const cycle = computeCycle(f.type, annual);
  const floors = parseInt(f.floors, 10) || 0;
  const price = computePrice(f.type, floors); // null until Type (and Floors, for elevators) are picked

  async function create() {
    if (!ready) {
      setErr("Oklahoma #, Building, and Account are required.");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const payload = { ...f, cycle, price: price == null ? "" : `$${price}` };
      const data = await postJson<{ row?: number }>("/api/elevators", payload);
      // Open the new elevator's profile right away (with its details and sheet
      // row) — its yearly cycle starts from the dashboard like any other. (Its
      // inspection opens once the steps before it are done; see inOrder.ts.)
      const cycleNum = cycle.match(/\d/)?.[0] || "1";
      const elevator: Elevator = {
        okla: f.okla.trim(),
        building: f.building.trim(),
        account: f.account.trim(),
        contact: f.contact,
        email: f.email,
        area: f.area,
        city: f.city,
        type: f.type,
        floors,
        cycle: cycleNum,
        due: f.due,
        row: data.row ?? undefined,
        lifecycle: [],
        carried: carriedFromForm(f),
        lastYear: { date: "", inspType: "Initial", test1: "", test5: "", certIssue: "Yes", condition: "No adverse conditions", notes: "" },
      };
      buzz();
      void refreshRoster(); // the new elevator appears in the list
      onCreated(elevator);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save");
      setBusy(false);
    }
  }

  return (
    <Screen>
      <TopBar back={{ label: "Elevators", onClick: onBack }} />
      <Title eyebrow="Add to the dashboard">New elevator</Title>

      <SectionLabel>Identity</SectionLabel>
      <Glass pad>
        <TextRow label="Oklahoma # (required)" value={f.okla} onChange={(v) => set("okla", v)} />
        <TextRow label="Building (required)" value={f.building} onChange={(v) => set("building", v)} />
        <TextRow label="Account (required)" value={f.account} onChange={(v) => set("account", v)} />
        <Field label="Type">
          <Chips options={NEW_TYPES} value={f.type} onChange={(v) => set("type", v)} />
        </Field>
        <TextRow label="Floors" value={f.floors} onChange={(v) => set("floors", v)} type="number" />
        <Field label="Inspection cycle (automatic)">
          <div className="flex items-center justify-between rounded-field bg-fill px-3.5 py-3">
            <span className="font-semibold">{cycle}</span>
            <span className="text-sm text-ink-3">{annual ? "annual exception" : "from type"}</span>
          </div>
        </Field>
        <label className="mb-4 flex items-start gap-2.5 text-[15px] text-ink-2">
          <input
            type="checkbox"
            checked={annual}
            onChange={(e) => setAnnual(e.target.checked)}
            className="mt-1 h-4 w-4 accent-accent"
          />
          <span>Hospital, nursing home, or mobility-restricted facility (inspect every year regardless of type)</span>
        </label>
        <TextRow label="Next due date" value={f.due} onChange={(v) => set("due", v)} type="date" />
      </Glass>

      <SectionLabel>For the state form</SectionLabel>
      <Glass pad>
        <p className="mb-3 text-sm text-ink-3">
          Saved on the dashboard, so every report has them. Fill in what you know — you can add the rest later on the
          elevator&apos;s profile.
        </p>
        <TechFields values={f} onChange={(k, v) => set(k, v)} />
      </Glass>

      <SectionLabel>Location & contact</SectionLabel>
      <Glass pad>
        <div className="grid grid-cols-2 gap-3">
          <TextRow label="City" value={f.city} onChange={(v) => set("city", v)} />
          <TextRow label="Area" value={f.area} onChange={(v) => set("area", v)} />
        </div>
        <TextRow label="Contact name" value={f.contact} onChange={(v) => set("contact", v)} />
        <TextRow label="Customer email" value={f.email} onChange={(v) => set("email", v)} type="email" />
        <TextRow label="Customer phone" value={f.phone} onChange={(v) => set("phone", v)} />
      </Glass>

      <SectionLabel>Maintenance company</SectionLabel>
      <Glass pad>
        <TextRow label="Company" value={f.maintCo} onChange={(v) => set("maintCo", v)} />
        <TextRow label="Contact" value={f.maintContact} onChange={(v) => set("maintContact", v)} />
        <TextRow label="Email" value={f.maintEmail} onChange={(v) => set("maintEmail", v)} type="email" />
        <TextRow label="Phone" value={f.maintPhone} onChange={(v) => set("maintPhone", v)} />
      </Glass>

      <SectionLabel>Billing</SectionLabel>
      <Glass pad>
        <div className="mb-4 flex items-baseline justify-between rounded-control bg-accent-soft px-4 py-3.5">
          <span className="text-sm font-medium text-accent-ink">Price (automatic)</span>
          <span className="text-2xl font-bold tracking-tight text-accent-ink">{formatPrice(price)}</span>
        </div>
        {price == null && (
          <p className="mb-4 text-sm text-warn">Pick a Type (and Floors, for elevators) above to price it.</p>
        )}
        <Field label="Money path">
          <Chips options={MONEY_PATHS} value={f.moneyPath} onChange={(v) => set("moneyPath", v)} />
        </Field>
      </Glass>

      {err && <p className="mt-5 px-1 text-sm font-semibold text-danger">{err}</p>}

      <Button full onClick={create} disabled={busy} className="mt-6">
        {busy ? "Saving…" : "Save elevator"}
      </Button>
      <p className="mt-3 px-1 text-sm text-ink-3">
        Adds the elevator to your dashboard and opens its profile. The automatic emails start from its due date;
        the inspection opens once the visit is booked.
      </p>
    </Screen>
  );
}
