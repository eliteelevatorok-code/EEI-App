#!/usr/bin/env node
// Put a daily dashboard backup (src/lib/backup.ts) back into a Google Sheet.
//
//   node scripts/restore-backup.mjs <backup.json> --sheet <spreadsheetId> [--tabs Elevators,Payments] [--live]
//
// - Each tab in the backup is cleared and rewritten as typed (formulas come back as formulas).
//   A tab that doesn't exist in the target is added. Tabs not in the backup are left alone.
//   Clearing keeps a tab's formatting, so a restore into an existing tab looks as before.
//   A tab this script has to ADD has no number formats: dates and dollars show as plain
//   numbers until you copy formats from a good copy (Paste special > Format only).
//   (Tested on the sandbox 2026-11-28: formulas and values identical; only display formats differ.)
// - Secrets are never in a backup: Config rows listed under "withheld" come back blank —
//   re-enter them (docs/ops-runbook.md).
// - Refuses the LIVE dashboard unless --live is given. Restore into a copy first,
//   check it, and only then (if at all) into the live sheet.
// Credentials: GOOGLE_SERVICE_ACCOUNT_JSON (same as the app), or .secrets/service-account.json.
import { readFileSync } from "node:fs";
import { GoogleAuth } from "google-auth-library";

const LIVE = "1HlV3pkQc0sdwghuzlcMRgC0WAkR-pSBOLDM8xjVP4Ss";
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const file = process.argv[2];
const sheet = arg("--sheet");
if (!file || !sheet) { console.error("usage: restore-backup.mjs <backup.json> --sheet <id> [--tabs A,B] [--live]"); process.exit(2); }
if (sheet === LIVE && !process.argv.includes("--live")) { console.error("Refusing the LIVE dashboard without --live. Restore into a copy first."); process.exit(2); }

const b = JSON.parse(readFileSync(file, "utf8"));
if (b.kind !== "eei-dashboard-backup") { console.error("Not an EEI dashboard backup file."); process.exit(2); }
const only = arg("--tabs")?.split(",").map((s) => s.trim());
const tabs = Object.keys(b.tabs).filter((t) => !only || only.includes(t));

const json = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
const auth = new GoogleAuth({ ...(json ? { credentials: JSON.parse(json) } : { keyFile: ".secrets/service-account.json" }), scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
const client = await auth.getClient();
const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheet}`;
const call = (url, method = "GET", data) => client.request({ url, method, data, timeout: 30_000 }).then((r) => r.data);
const q = (t) => `'${t.replace(/'/g, "''")}'`;

const have = new Set(((await call(`${base}?fields=sheets.properties.title`)).sheets ?? []).map((s) => s.properties.title));
const add = tabs.filter((t) => !have.has(t)).map((title) => ({ addSheet: { properties: { title } } }));
if (add.length) {
  await call(`${base}:batchUpdate`, "POST", { requests: add });
  console.log(`Added missing tabs (copy their formats from a good copy): ${add.map((a) => a.addSheet.properties.title).join(", ")}`);
}
for (const t of tabs) {
  await call(`${base}/values/${encodeURIComponent(`${q(t)}!A1:ZZ`)}:clear`, "POST", {});
  const rows = b.tabs[t];
  if (rows.length) await call(`${base}/values:batchUpdate`, "POST", { valueInputOption: "USER_ENTERED", data: [{ range: `${q(t)}!A1`, values: rows }] });
  console.log(`restored ${t}: ${rows.length} rows`);
}
if (b.withheld?.length) console.log(`Re-enter these Config values by hand (never backed up): ${b.withheld.join(", ")}`);
console.log(`Backup taken ${b.takenAt} from ${b.sheetId === LIVE ? "the live dashboard" : b.sheetId}.`);
