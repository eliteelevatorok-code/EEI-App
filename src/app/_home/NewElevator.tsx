import { useState } from "react";
import { refreshRoster } from "@/lib/roster-store";
import { postJson } from "@/lib/net";
import { type Elevator } from "@/lib/data";
import { computeCycle, computePrice, formatPrice } from "@/lib/pricing";
import { DEVICE_TYPE_CODE, ENTITY_TYPE_CODE, MACHINE_TYPE_CODE } from "@/lib/formCodes";
import { TECH, TECH_KEYS, type TechKey, type TechKind } from "@/lib/tech";
import { fieldProblems } from "@/lib/fields";
import { copyFields } from "@/lib/folders";
import { FolderPicker } from "./FolderPicker";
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
  price: string; moneyPath: string; folder: string;
} & Record<TechKey, string>; // + the state-form details (saved on the dashboard, AQ–BK)
const BLANK_FORM: NewForm = {
  okla: "", building: "", account: "", type: "", floors: "", cycle: "", due: "",
  city: "", area: "", contact: "", email: "", phone: "",
  maintCo: "", maintContact: "", maintEmail: "", maintPhone: "", price: "", moneyPath: "", folder: "",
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
  error,
  id,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  error?: string;
  id?: string;
}) {
  return (
    <Field label={label} error={error} id={id}>
      <input
        className={"input" + (error ? " ring-2 ring-danger" : "")}
        type={type}
        value={value}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

export function scrollToField(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "center" });
}

// The state-form details (serial, permit, owner, …) as input boxes / choices —
// the same set on "New elevator" and on the profile's "For the state form" editor.
export function TechFields({
  values,
  onChange,
  only,
  errors,
}: {
  values: Record<TechKey, string>;
  onChange: (k: TechKey, v: string) => void;
  only?: TechKey[]; // just these (the report screen's missing ones)
  errors?: Partial<Record<string, string>>;
}) {
  const choices: Partial<Record<TechKind, string[]>> = { device: DEVICE_TYPES, machine: MACHINE_TYPES, entity: ENTITY_TYPES };
  return (
    <>
      {TECH.filter((t) => !only || only.includes(t.key)).map((t) =>
        choices[t.kind] ? (
          <Field key={t.key} label={t.label} error={errors?.[t.key]} id={`field-${t.key}`}>
            <Chips options={choices[t.kind]!} value={values[t.key]} onChange={(v) => onChange(t.key, v)} />
          </Field>
        ) : (
          <TextRow key={t.key} label={t.label} value={values[t.key]} placeholder={t.hint} error={errors?.[t.key]} id={`field-${t.key}`} onChange={(v) => onChange(t.key, v)} />
        ),
      )}
    </>
  );
}

// `from`: "Copy to new elevator" — start with that elevator's site info (see copyFields).
export function NewElevator({
  from,
  folders,
  onBack,
  onCreated,
}: {
  from?: Elevator | null;
  folders: string[];
  onBack: () => void;
  onCreated: (e: Elevator) => void;
}) {
  const [start] = useState(() => {
    if (!from) return { form: BLANK_FORM, annual: false };
    const { annual, ...fields } = copyFields(from);
    return { form: { ...BLANK_FORM, ...fields }, annual };
  });
  const [f, setF] = useState<NewForm>(start.form);
  const [annual, setAnnual] = useState(start.annual); // hospital/nursing-home/mobility exception
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const set = <K extends keyof NewForm>(k: K, v: string) => {
    setF((p) => ({ ...p, [k]: v }));
    setFieldErr((p) => {
      if (!p[k as string]) return p;
      const next = { ...p };
      delete next[k as string];
      return next;
    });
  };
  const ready = f.okla.trim() && f.building.trim() && f.account.trim();
  const cycle = computeCycle(f.type, annual);
  const floors = parseInt(f.floors, 10) || 0;
  const price = computePrice(f.type, floors); // null until Type (and Floors, for elevators) are picked

  async function create() {
    if (!ready) {
      setErr("Oklahoma #, Building, and Account are required.");
      return;
    }
    const payload = { ...f, cycle, price: price == null ? f.price : `$${price}` };
    const problems = fieldProblems(payload);
    if (Object.keys(problems).length) {
      setFieldErr(problems);
      setErr(Object.values(problems)[0]);
      scrollToField(`field-${Object.keys(problems)[0]}`);
      return;
    }
    setBusy(true);
    setErr("");
    setFieldErr({});
    try {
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
        folder: f.folder,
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
      {from && (
        <p className="mt-3 rounded-field bg-accent-soft px-3.5 py-3 text-sm text-accent-ink">
          Copied from {from.building} (OK # {from.okla}). Type this elevator&apos;s own OK #, serial number and other
          unit details below. Nothing from its emails, quote, report or invoice is copied.
        </p>
      )}

      <SectionLabel>Identity</SectionLabel>
      <Glass pad>
        <TextRow id="field-okla" label="Oklahoma # (required)" value={f.okla} error={fieldErr.okla} onChange={(v) => set("okla", v)} />
        <TextRow id="field-building" label="Building (required)" value={f.building} error={fieldErr.building} onChange={(v) => set("building", v)} />
        <TextRow id="field-account" label="Account (required)" value={f.account} error={fieldErr.account} onChange={(v) => set("account", v)} />
        <Field label="Type">
          <Chips options={NEW_TYPES} value={f.type} onChange={(v) => set("type", v)} />
        </Field>
        <TextRow id="field-floors" label="Floors" value={f.floors} error={fieldErr.floors} onChange={(v) => set("floors", v)} type="number" />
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
        <TextRow id="field-due" label="Next due date" value={f.due} error={fieldErr.due} onChange={(v) => set("due", v)} type="date" />
      </Glass>

      <SectionLabel>For the state form</SectionLabel>
      <Glass pad>
        <p className="mb-3 text-sm text-ink-3">
          Saved on the dashboard, so every report has them. Fill in what you know — you can add the rest later on the
          elevator&apos;s profile.
        </p>
        <TechFields values={f} errors={fieldErr} onChange={(k, v) => set(k, v)} />
      </Glass>

      <SectionLabel>Folder</SectionLabel>
      <Glass pad>
        <FolderPicker value={f.folder} folders={folders} onChange={(v) => set("folder", v)} />
      </Glass>

      <SectionLabel>Location & contact</SectionLabel>
      <Glass pad>
        <div className="grid grid-cols-2 gap-3">
          <TextRow label="City" value={f.city} onChange={(v) => set("city", v)} />
          <TextRow label="Area" value={f.area} onChange={(v) => set("area", v)} />
        </div>
        <TextRow label="Contact name" value={f.contact} onChange={(v) => set("contact", v)} />
        <TextRow id="field-email" label="Customer email" value={f.email} error={fieldErr.email} onChange={(v) => set("email", v)} type="email" />
        <TextRow id="field-phone" label="Customer phone" value={f.phone} error={fieldErr.phone} onChange={(v) => set("phone", v)} type="tel" />
      </Glass>

      <SectionLabel>Maintenance company</SectionLabel>
      <Glass pad>
        <TextRow label="Company" value={f.maintCo} onChange={(v) => set("maintCo", v)} />
        <TextRow label="Contact" value={f.maintContact} onChange={(v) => set("maintContact", v)} />
        <TextRow id="field-maintEmail" label="Email" value={f.maintEmail} error={fieldErr.maintEmail} onChange={(v) => set("maintEmail", v)} type="email" />
        <TextRow id="field-maintPhone" label="Phone" value={f.maintPhone} error={fieldErr.maintPhone} onChange={(v) => set("maintPhone", v)} type="tel" />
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
        {busy ? "Saving to the dashboard…" : "Save elevator"}
      </Button>
      <p className="mt-3 px-1 text-sm text-ink-3">
        Adds the elevator to your dashboard and opens its profile. The automatic emails start from its due date;
        the inspection opens once the visit is booked.
      </p>
    </Screen>
  );
}
