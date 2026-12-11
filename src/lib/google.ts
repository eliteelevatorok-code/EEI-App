import { DASHBOARD_ID, isVercelPreview } from "@/lib/dashboard";
import { GoogleAuth, OAuth2Client } from "google-auth-library";
import { readFileSync } from "node:fs";
import { readConfig } from "@/lib/config";
import { LIMIT, withTimeLimit } from "@/lib/timeLimit";
import { ELEVATOR_HEADERS, LayoutError, layoutProblems, letter } from "@/lib/layout";

// The app's Google robot login. Locally it reads the key file in .secrets/;
// on Vercel it reads the same JSON from an env var (no file on the server).
const SCOPES = [
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/drive",
];

let authInstance: GoogleAuth | null = null;
function auth(): GoogleAuth {
  if (authInstance) return authInstance;
  const json = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  authInstance = json
    ? new GoogleAuth({ credentials: JSON.parse(json), scopes: SCOPES })
    : new GoogleAuth({ keyFile: ".secrets/service-account.json", scopes: SCOPES });
  return authInstance;
}

const REPORTS_FOLDER_ID = "17-QkyhTDbDCkfRVU0QfYAiPjUS0cXO8w";

// Drive uploads run as Robert's own account (a service account has no storage
// of its own on a personal Gmail). That needs his Google sign-in, made from the
// app: Settings → Google Drive → Connect. The sign-in's long-lived token is kept
// in the private Config tab (row DRIVE_TOKEN), so reconnecting never involves
// copying keys anywhere. (Older fallbacks: a Vercel env var, or the local
// .secrets file in development.)
export const DRIVE_TOKEN = "googleDriveToken";
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

// The app's Google sign-in client (id + secret from env vars, or .secrets locally).
// `redirect` is needed only while signing in.
export function googleSignIn(redirect?: string): OAuth2Client {
  let clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  let clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    const conf = JSON.parse(readFileSync(".secrets/oauth-client.json", "utf8"));
    const c = conf.web || conf.installed;
    clientId = c.client_id;
    clientSecret = c.client_secret;
  }
  return new OAuth2Client(clientId, clientSecret, redirect);
}

async function driveOwner(): Promise<OAuth2Client> {
  const refreshToken =
    (await readConfig()).get(DRIVE_TOKEN) ||
    process.env.GOOGLE_OAUTH_REFRESH_TOKEN ||
    JSON.parse(readFileSync(".secrets/oauth-token.json", "utf8")).refresh_token;
  const client = googleSignIn();
  client.setCredentials({ refresh_token: refreshToken });
  return client;
}

// One Google API call (Sheets or Drive) with a hard time limit: Google's own
// request timeout, plus an outer limit in case the sign-in step itself stalls.
type GoogleClient = Pick<OAuth2Client, "request">;
type GoogleRequest = Parameters<OAuth2Client["request"]>[0];
function googleRequest<T>(client: GoogleClient, opts: GoogleRequest, ms: number, what: string) {
  return withTimeLimit(client.request<T>({ ...opts, timeout: ms }), ms + 2_000, what);
}

// Is the Drive sign-in still good? (Google can revoke it, e.g. if the password
// changes.) Asks Google for a fresh access pass; false if it refuses.
export async function driveConnected(): Promise<boolean> {
  try {
    const client = await driveOwner();
    return Boolean((await withTimeLimit(client.getAccessToken(), LIMIT.googleSignIn, "Google Drive sign-in")).token);
  } catch {
    return false;
  }
}

const SHEET_URL = `https://sheets.googleapis.com/v4/spreadsheets/${DASHBOARD_ID}`;

// One request to the Sheets API. If Google answers "too many requests" (429 —
// the limit is 60 reads a minute) or has a brief server hiccup (5xx), wait and
// try again: 1s, then 2s, then 4s, plus a little randomness — the retry pattern
// Google recommends. Any other error, or a 4th failure, is passed on.
// Every attempt has a hard time limit (timeLimit.ts); one that runs out of time
// is NOT retried — a slow Google fails fast and the next scheduled check retries.
// `repeatable: false` (appends) retries only on 429, which means Google did
// nothing — a 5xx might have half-succeeded, and repeating would add a duplicate row.
async function sheets<T>(opts: { url: string; method?: string; data?: unknown }, repeatable = true): Promise<T> {
  const client = await withTimeLimit(auth().getClient(), LIMIT.googleSignIn, "Google sign-in");
  for (let attempt = 0; ; attempt++) {
    try {
      return (await googleRequest<T>(client, opts, LIMIT.sheets, "Google Sheets")).data;
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status ?? 0;
      const retryable = status === 429 || (repeatable && status >= 500);
      if (attempt >= 3 || !retryable) throw err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt + Math.random() * 400));
    }
  }
}

// Every value the app writes goes through here first. Google Sheets treats text
// that starts with = (and sometimes + - @) as a FORMULA — so a customer typing
// "=IMPORTXML(...)" as their PO number could plant a live formula in the
// dashboard. Anything that looks like a formula is stored as plain text instead
// (the leading apostrophe tells Sheets "this is text"; it isn't shown). Plain
// numbers, dates and phone numbers like "-5", "+1 405 555 0100" or "9/29/2026"
// are left alone.
export function safeCell(v: string): string {
  const s = String(v ?? "");
  if (!/^[=+\-@]/.test(s)) return s;
  if (/^[+-]?[\d\s().,/:-]+$/.test(s)) return s; // just a number / phone / date
  return "'" + s;
}

// Column-layout guard for the Elevators tab (see src/lib/layout.ts). Checked at
// most once a minute per server; a moved layout throws LayoutError before any
// read or write of that tab. Reading the header itself never trips it.
const LAYOUT_TTL = 60_000;
let layoutSeen: { at: number; problems: string[] } | null = null;
export async function elevatorLayoutProblems(fresh = false): Promise<string[]> {
  if (!fresh && layoutSeen && Date.now() - layoutSeen.at < LAYOUT_TTL) return layoutSeen.problems;
  const res = await sheets<{ values?: string[][] }>({ url: `${SHEET_URL}/values/${encodeURIComponent(`Elevators!A1:${letter(ELEVATOR_HEADERS.length - 1)}1`)}` });
  layoutSeen = { at: Date.now(), problems: layoutProblems(res.values?.[0] ?? []) };
  return layoutSeen.problems;
}
async function guard(...ranges: string[]): Promise<void> {
  if (!ranges.some((r) => /^'?Elevators'?!/.test(r))) return;
  const problems = await elevatorLayoutProblems();
  if (problems.length) throw new LayoutError(problems);
}

// Read a range; returns rows of string cells.
export async function readRange(range: string): Promise<string[][]> {
  await guard(range);
  const res = await sheets<{ values?: string[][] }>({ url: `${SHEET_URL}/values/${encodeURIComponent(range)}` });
  return res.values ?? [];
}

// For the daily backup only: cells as typed — formulas as formulas — and no
// column-layout check (a backup must still be taken when the layout is wrong).
export async function readRangeAsTyped(range: string): Promise<string[][]> {
  const res = await sheets<{ values?: string[][] }>({ url: `${SHEET_URL}/values/${encodeURIComponent(range)}?valueRenderOption=FORMULA` });
  return res.values ?? [];
}

// Overwrite a single cell (e.g. "Elevators!Y5") with a value.
export async function writeCell(a1: string, value: string): Promise<void> {
  await guard(a1);
  await sheets({
    url: `${SHEET_URL}/values/${encodeURIComponent(a1)}?valueInputOption=USER_ENTERED`,
    method: "PUT",
    data: { values: [[safeCell(value)]] },
  });
}

// Overwrite several cells in ONE request: [["Elevators!U5", "Received"], …].
// Cheaper than several writeCell calls and keeps Google's per-minute limit happy.
// `raw`: store the text exactly as given (no date/number guessing by Sheets) —
// e.g. a fast-track time, which the automation must read back as written.
export async function writeCells(cells: [a1: string, value: string][], raw = false): Promise<void> {
  if (!cells.length) return;
  await guard(...cells.map(([a1]) => a1));
  await sheets({
    url: `${SHEET_URL}/values:batchUpdate`,
    method: "POST",
    data: { valueInputOption: raw ? "RAW" : "USER_ENTERED", data: cells.map(([range, v]) => ({ range, values: [[safeCell(v)]] })) },
  });
}

// Append a row to the end of a table (e.g. "Elevators!A:R"); returns the sheet
// row number it landed on (parsed from the API's updatedRange), or null.
export async function appendRow(range: string, values: string[]): Promise<number | null> {
  await guard(range);
  const res = await sheets<{ updates?: { updatedRange?: string } }>({
    url: `${SHEET_URL}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    method: "POST",
    data: { values: [values.map(safeCell)] },
  }, false);
  const m = res.updates?.updatedRange?.match(/![A-Z]+(\d+):/);
  return m ? parseInt(m[1], 10) : null;
}

// Delete one row from a tab (shifts the rows below it up). The header row (1)
// is never deleted. Used to archive an elevator off Elevators, and to take it
// off the Removed tab when it's restored.
export async function deleteSheetRow(tab: string, row: number): Promise<void> {
  if (!Number.isInteger(row) || row < 2) throw new Error("Can't delete that row.");
  await guard(`'${tab.replace(/'/g, "''")}'!A${row}`);
  const meta = await sheets<{ sheets?: { properties?: { title?: string; sheetId?: number } }[] }>({
    url: `${SHEET_URL}?fields=sheets.properties(title,sheetId)`,
  });
  const sheetId = (meta.sheets ?? []).find((s) => s.properties?.title === tab)?.properties?.sheetId;
  if (sheetId == null) throw new Error(`No tab named ${tab}.`);
  await sheets({
    url: `${SHEET_URL}:batchUpdate`,
    method: "POST",
    data: { requests: [{ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: row - 1, endIndex: row } } }] },
  }, false);
}

// Make sure a tab has at least `count` columns (adds the missing ones on the right).
// Only ever appends — nothing is inserted or moved.
export async function ensureColumns(tab: string, count: number): Promise<void> {
  const meta = await sheets<{ sheets?: { properties?: { title?: string; sheetId?: number; gridProperties?: { columnCount?: number } } }[] }>({
    url: `${SHEET_URL}?fields=sheets.properties(title,sheetId,gridProperties.columnCount)`,
  });
  const p = (meta.sheets ?? []).find((s) => s.properties?.title === tab)?.properties;
  if (p?.sheetId == null) throw new Error(`No tab named ${tab}.`);
  const have = p.gridProperties?.columnCount ?? 0;
  if (have >= count) return;
  await sheets({
    url: `${SHEET_URL}:batchUpdate`,
    method: "POST",
    data: { requests: [{ appendDimension: { sheetId: p.sheetId, dimension: "COLUMNS", length: count - have } }] },
  }, false);
}

// Make sure a tab exists on the dashboard (adding it, with its header row, if
// not). Remembered for the life of the server, so it's checked once.
// Every tab's name, in sheet order (the daily backup reads them all).
export async function listTabs(): Promise<string[]> {
  const res = await sheets<{ sheets?: { properties?: { title?: string } }[] }>({ url: `${SHEET_URL}?fields=sheets.properties.title` });
  return (res.sheets ?? []).map((s) => s.properties?.title ?? "").filter(Boolean);
}

const knownTabs = new Set<string>();
export async function ensureTab(title: string, header: string[]): Promise<void> {
  if (knownTabs.has(title)) return;
  const res = await sheets<{ sheets?: { properties?: { title?: string } }[] }>({ url: `${SHEET_URL}?fields=sheets.properties.title` });
  if (!(res.sheets ?? []).some((s) => s.properties?.title === title)) {
    try {
      await sheets({ url: `${SHEET_URL}:batchUpdate`, method: "POST", data: { requests: [{ addSheet: { properties: { title } } }] } }, false);
    } catch (err) {
      // Two requests at once: the other one just added it — that's fine.
      if (!/already exists/i.test(err instanceof Error ? err.message : String(err))) throw err;
    }
    await writeCells(header.map((h, i) => [`'${title}'!${String.fromCharCode(65 + i)}1`, h] as [string, string]), true);
  }
  knownTabs.add(title);
}

// Find a folder by name under a parent, or create it. Runs as Robert (owner).
async function findOrCreateFolder(name: string, parentId: string): Promise<string> {
  const client = await driveOwner();
  const safe = name.replace(/'/g, "\\'");
  const q = `mimeType='application/vnd.google-apps.folder' and trashed=false and '${parentId}' in parents and name='${safe}'`;
  const found = await googleRequest<{ files: { id: string }[] }>(client, {
    url: `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)`,
  }, LIMIT.drive, "Google Drive");
  if (found.data.files?.length) return found.data.files[0].id;
  const created = await googleRequest<{ id: string }>(client, {
    url: "https://www.googleapis.com/drive/v3/files?fields=id",
    method: "POST",
    data: { name, mimeType: "application/vnd.google-apps.folder", parents: [parentId] },
  }, LIMIT.drive, "Google Drive");
  return created.data.id;
}

// A file the app saved to Drive, found from its link (".../file/d/<id>/view").
// Name only by default; `withBytes` also downloads it. Null if the link is
// unreadable or the file was deleted or put in the trash.
// Read by the robot account (the Reports folder is shared with it), so reading
// never depends on Robert's Drive sign-in — only saving does.
export async function driveFile(
  link: string,
  withBytes = false,
): Promise<{ name: string; bytes?: Uint8Array } | null> {
  const id = link.match(/\/d\/([\w-]+)/)?.[1];
  if (!id) return null;
  const client = await withTimeLimit(auth().getClient(), LIMIT.googleSignIn, "Google sign-in");
  try {
    const meta = await googleRequest<{ name: string; trashed?: boolean }>(client, {
      url: `https://www.googleapis.com/drive/v3/files/${id}?fields=name,trashed`,
    }, LIMIT.drive, "Google Drive");
    if (meta.data.trashed) return null;
    if (!withBytes) return { name: meta.data.name };
    const file = await googleRequest<ArrayBuffer>(client, {
      url: `https://www.googleapis.com/drive/v3/files/${id}?alt=media`,
      responseType: "arraybuffer",
    }, LIMIT.drive, "Google Drive");
    return { name: meta.data.name, bytes: new Uint8Array(file.data) };
  } catch (err) {
    if ((err as { response?: { status?: number } }).response?.status === 404) return null;
    throw err;
  }
}

// Upload any file into the account's own subfolder of the Reports folder.
// Returns the file's shareable link. mimeType defaults to PDF.
export async function uploadFile(
  name: string,
  bytes: Uint8Array,
  mimeType = "application/pdf",
  account?: string,
): Promise<string> {
  // This folder is the live Reports folder. A preview must not write there
  // (the Drive sign-in can still come from a shared Vercel token).
  if (isVercelPreview()) throw new Error("Preview deployments don't save files to the live Drive folder.");
  const client = await driveOwner();
  const parent = account ? await findOrCreateFolder(account, REPORTS_FOLDER_ID) : REPORTS_FOLDER_ID;
  const boundary = "eei" + Date.now().toString(16);
  const meta = JSON.stringify({ name, parents: [parent], mimeType });
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`;
  const tail = `\r\n--${boundary}--`;
  const body = Buffer.concat([Buffer.from(head, "utf8"), Buffer.from(bytes), Buffer.from(tail, "utf8")]);
  const res = await googleRequest<{ id: string; webViewLink?: string }>(client, {
    url: "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink",
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  }, LIMIT.driveUpload, "Google Drive upload");
  return res.data.webViewLink ?? `https://drive.google.com/file/d/${res.data.id}/view`;
}

// Save a file by name: if the account's folder already has a file with this
// exact name, its content is replaced instead of adding a second copy. Drive
// keeps the earlier version in the file's history. Double taps, retries and
// corrected re-sends all end with ONE file (stress test, 2026-11-28). Two saves
// of the same name at the same moment (a double-tapped submit) share one upload
// on this server instance instead of racing to create two files.
const saving = new Map<string, Promise<string>>();
export function saveFileReplacing(name: string, bytes: Uint8Array, mimeType: string, account?: string): Promise<string> {
  const key = `${account ?? ""}/${name}`;
  const running = saving.get(key);
  if (running) return running;
  const p = replaceOrUpload(name, bytes, mimeType, account).finally(() => saving.delete(key));
  saving.set(key, p);
  return p;
}

async function replaceOrUpload(name: string, bytes: Uint8Array, mimeType: string, account?: string): Promise<string> {
  if (isVercelPreview()) throw new Error("Preview deployments don't save files to the live Drive folder.");
  const client = await driveOwner();
  const parent = account ? await findOrCreateFolder(account, REPORTS_FOLDER_ID) : REPORTS_FOLDER_ID;
  const q = `trashed=false and '${parent}' in parents and name='${name.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  const found = await googleRequest<{ files?: { id: string; webViewLink?: string }[] }>(client, {
    url: `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,webViewLink)`,
  }, LIMIT.drive, "Google Drive");
  const existing = found.data.files?.[0];
  if (!existing) return uploadFile(name, bytes, mimeType, account);
  await googleRequest(client, {
    url: `https://www.googleapis.com/upload/drive/v3/files/${existing.id}?uploadType=media`,
    method: "PATCH",
    headers: { "Content-Type": mimeType },
    body: Buffer.from(bytes),
  }, LIMIT.driveUpload, "Google Drive upload");
  return existing.webViewLink ?? `https://drive.google.com/file/d/${existing.id}/view`;
}

// A finished report (same customer, date and building → same name, see reportName.ts).
export const saveReportFile = (name: string, bytes: Uint8Array, account?: string) =>
  saveFileReplacing(name, bytes, "application/pdf", account);
