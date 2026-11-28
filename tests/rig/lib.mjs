// Helpers for attack scripts that run against the test rig (tests/rig/run.sh).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const RIG = process.env.RIG_DIR || "/workspace/eei-rig";
export const BASE = process.env.RIG_BASE || "http://127.0.0.1:3105";
export const KEY = { "x-scheduler-key": "rig-scheduler-key" };
const HERE = dirname(fileURLToPath(import.meta.url));

export const state = () => JSON.parse(readFileSync(join(RIG, "state.json"), "utf8"));
export const saveState = (s) => writeFileSync(join(RIG, "state.json"), JSON.stringify(s));
export const outbox = () =>
  existsSync(join(RIG, "outbox.jsonl")) ? readFileSync(join(RIG, "outbox.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
export const clearOutbox = () => writeFileSync(join(RIG, "outbox.jsonl"), "");
export const faults = (f) => writeFileSync(join(RIG, "faults.json"), JSON.stringify(f));

// Fresh fake dashboard (same as a new rig start), keeping the server running.
export function reseed() {
  const tmp = join(RIG, "reseed");
  execFileSync("node", [join(HERE, "seed.mjs"), tmp]);
  const fresh = JSON.parse(readFileSync(join(tmp, "state.json"), "utf8"));
  // Keep the phones' keys the running server already knows nothing about? They live
  // only in state, so taking the fresh ones is fine.
  saveState(fresh);
  clearOutbox();
  faults({});
  return fresh;
}

export const KEYS = JSON.parse(readFileSync(join(RIG, "seed-rows.json"), "utf8")).keys;
export const col = (k) => KEYS.indexOf(k);
export const rows = () => state().sheets.Elevators.slice(1);
export const rowOf = (okla) => rows().findIndex((r) => (r[0] ?? "").trim() === okla) + 2; // sheet row, 1 = header
export const cellOf = (okla, k) => (rows()[rowOf(okla) - 2] ?? [])[col(k)] ?? "";
export function setCell(okla, k, v) {
  const s = state();
  const i = s.sheets.Elevators.findIndex((r, n) => n > 0 && (r[0] ?? "").trim() === okla);
  while (s.sheets.Elevators[i].length <= col(k)) s.sheets.Elevators[i].push("");
  s.sheets.Elevators[i][col(k)] = v;
  saveState(s);
}

export async function api(method, path, body, headers = {}) {
  const t0 = Date.now();
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    if (body instanceof FormData) init.body = body;
    else {
      init.body = typeof body === "string" ? body : JSON.stringify(body);
      init.headers["content-type"] = "application/json";
    }
  }
  try {
    const res = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(120_000) });
    const type = res.headers.get("content-type") || "";
    const data = type.includes("json") ? await res.json() : type.includes("pdf") ? { pdfBytes: (await res.arrayBuffer()).byteLength, headers: Object.fromEntries(res.headers) } : (await res.text()).slice(0, 300);
    return { status: res.status, data, ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, data: String(e), ms: Date.now() - t0 };
  }
}
