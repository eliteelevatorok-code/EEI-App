import { listTabs, readRangeAsTyped, saveFileReplacing } from "@/lib/google";
import { readConfig, writeConfig } from "@/lib/config";
import { DASHBOARD_ID } from "@/lib/dashboard";
import { isoToday } from "@/lib/dates";

// DAILY BACKUP OF THE DASHBOARD (production checklist, 2026-11-28). The Google
// Sheet is the app's whole database. Google keeps its version history, but that
// only helps while the file itself exists and someone can find the right
// version; a bad bulk edit (or a script) can also wreck many rows at once. So
// once a day the app saves every tab's values as one JSON file in Drive:
// Reports folder → "_Backups" → "EEI dashboard backup YYYY-MM-DD.json" (a
// second run the same day replaces that day's file). Restore: scripts/restore-backup.mjs
// (docs/ops-runbook.md).
//
// Secrets are NOT copied: a Config row whose name looks like a key, token or
// secret is saved with an empty value (it's re-entered after a restore — the
// runbook lists them). Everything else is copied as typed — formulas stay formulas.

export const BACKUP_FOLDER = "_Backups";
export const LAST_BACKUP = "lastBackup"; // Config row: the Oklahoma day of the last good backup
const SENSITIVE = /secret|private|token|refresh|realm|client|key|password/i;
export const isSensitive = (name: string) => SENSITIVE.test(name) && name !== "vapidPublic";

export type Backup = { kind: "eei-dashboard-backup"; version: 1; sheetId: string; takenAt: string; tabs: Record<string, string[][]>; withheld: string[] };

export async function takeBackup(now = new Date()): Promise<Backup> {
  const tabs: Record<string, string[][]> = {};
  const withheld: string[] = [];
  for (const t of await listTabs()) {
    const rows = await readRangeAsTyped(`'${t.replace(/'/g, "''")}'!A1:ZZ`);
    if (t === "Config") {
      tabs[t] = rows.map((r) => {
        const name = (r[0] ?? "").trim();
        if (name && isSensitive(name)) { withheld.push(name); return [r[0] ?? "", ""]; }
        return r;
      });
    } else tabs[t] = rows;
  }
  return { kind: "eei-dashboard-backup", version: 1, sheetId: DASHBOARD_ID, takenAt: now.toISOString(), tabs, withheld };
}

// Once per Oklahoma day (called from the hourly /api/push/run). Returns what it
// did; throws only when the backup itself failed (the caller alerts).
export async function dailyBackup(): Promise<{ saved: boolean; file?: string; reason?: string }> {
  const today = isoToday();
  if ((await readConfig()).get(LAST_BACKUP) === today) return { saved: false, reason: "already backed up today" };
  const b = await takeBackup();
  const name = `EEI dashboard backup ${today}.json`;
  const file = await saveFileReplacing(name, new TextEncoder().encode(JSON.stringify(b)), "application/json", BACKUP_FOLDER);
  await writeConfig(LAST_BACKUP, today);
  return { saved: true, file };
}
