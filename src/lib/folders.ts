import type { Account, Elevator } from "@/lib/data";
import { TECH, type TechKey } from "@/lib/tech";
import { computeCycle } from "@/lib/pricing";

// Folders Robert makes to sort his elevators (dashboard column BZ, "Folder"). A
// folder exists only while an elevator is in it — there's no folder list on the
// sheet, so an empty folder simply disappears.

export const NO_FOLDER = "No folder";

// The names in use, A–Z, one spelling per name ("casady" and "Casady" are one folder).
export function folderNames(accounts: Account[] | null): string[] {
  const seen = new Map<string, string>();
  for (const a of accounts ?? []) {
    for (const u of a.units) {
      const f = (u.folder ?? "").trim();
      if (f && !seen.has(f.toLowerCase())) seen.set(f.toLowerCase(), f);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

// What to save for a typed or picked name: trimmed, an existing folder's own
// spelling if it matches, and "" for "No folder".
export function canonicalFolder(typed: string, existing: string[]): string {
  const t = typed.trim().replace(/\s+/g, " ");
  if (!t || t.toLowerCase() === NO_FOLDER.toLowerCase()) return "";
  return existing.find((f) => f.toLowerCase() === t.toLowerCase()) ?? t;
}

// Elevators grouped by folder: named folders A–Z, then "No folder" last.
// `extra`: folders just made that have no elevator yet (shown empty until one is added).
export function groupByFolder(units: Elevator[], extra: string[] = []): { name: string; units: Elevator[] }[] {
  const groups = new Map<string, { name: string; units: Elevator[] }>();
  for (const name of extra) groups.set(name.toLowerCase(), { name, units: [] });
  for (const u of units) {
    const f = (u.folder ?? "").trim();
    const g = groups.get(f.toLowerCase());
    if (g) g.units.push(u);
    else groups.set(f.toLowerCase(), { name: f || NO_FOLDER, units: [u] });
  }
  const all = [...groups.values()];
  return [...all.filter((g) => g.name !== NO_FOLDER).sort((a, b) => a.name.localeCompare(b.name)), ...all.filter((g) => g.name === NO_FOLDER)];
}

// "Copy to new elevator": the site info that two elevators in one building share.
// Everything that belongs to one unit (OK #, serial, permit, capacity, speed, rise,
// openings, landings, device/machine type, years, hoistway/device location) and
// every lifecycle step (emails, quote, PO, visit, trip day, report, invoice, paid,
// fast track, booking) is NOT copied — a copy starts fresh. The due date is left
// for Robert to enter.
const SHARED_TECH: TechKey[] = [
  "owner", "ownerAttention", "ownerAddress", "ownerCity", "ownerState", "ownerZip",
  "locationAddress", "locationZip", "county", "entityType", "natureOfBusiness",
];
export type CopiedFields = {
  building: string; area: string; city: string; account: string;
  contact: string; email: string; phone: string;
  maintCo: string; maintContact: string; maintEmail: string; maintPhone: string;
  type: string; floors: string; price: string; moneyPath: string; folder: string;
  annual: boolean; // cycle was set to yearly although the type's own cycle is longer
} & Partial<Record<TechKey, string>>;

export function copyFields(e: Elevator): CopiedFields {
  const carried = new Map(e.carried.map((c) => [c.label, c.value]));
  const tech: Partial<Record<TechKey, string>> = {};
  for (const t of TECH) if (SHARED_TECH.includes(t.key)) tech[t.key] = carried.get(t.label) ?? "";
  return {
    building: e.building, area: e.area ?? "", city: e.city ?? "", account: e.account === "Unassigned" ? "" : e.account,
    contact: e.contact ?? "", email: e.email ?? "", phone: e.phone ?? "",
    maintCo: e.maintCo ?? "", maintContact: e.maintContact ?? "", maintEmail: e.maintEmail ?? "", maintPhone: e.maintPhone ?? "",
    type: e.type ?? "", floors: e.floors ? String(e.floors) : "", price: e.price ?? "", moneyPath: e.moneyPath ?? "",
    folder: (e.folder ?? "").trim(),
    annual: e.cycle === "1" && computeCycle(e.type ?? "", false) !== "1 yr",
    ...tech,
  };
}
