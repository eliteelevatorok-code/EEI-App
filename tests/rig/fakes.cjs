// Fake outside world for the test rig. Every request the app makes to another
// service lands here instead of the internet: Google Sheets/Drive/sign-in,
// QuickBooks, Calendly, Anthropic and the phones' push service. State lives in a
// JSON file (RIG_STATE) so tests can read and hand-edit the "sheet" between
// requests; everything that would have left the building is appended to
// RIG_OUTBOX (one JSON line each) so tests can judge it. Unknown hosts are
// REFUSED, so nothing can leak. The live dashboard id is refused outright.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const LIVE_SHEET = "1HlV3pkQc0sdwghuzlcMRgC0WAkR-pSBOLDM8xjVP4Ss";
const STATE = process.env.RIG_STATE;
const OUTBOX = process.env.RIG_OUTBOX;
const FAULTS = process.env.RIG_FAULTS; // optional JSON: { sheets: { delayMs, status, times }, qb: …, calendly: …, push: …, drive: … }
const SHEET_ID = process.env.RIG_SHEET_ID;
if (!STATE || !OUTBOX || !SHEET_ID) throw new Error("rig: RIG_STATE, RIG_OUTBOX and RIG_SHEET_ID are required");
if (SHEET_ID === LIVE_SHEET) throw new Error("rig: refusing to run against the LIVE dashboard");

const load = () => JSON.parse(fs.readFileSync(STATE, "utf8"));
const save = (s) => {
  const tmp = STATE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(s));
  fs.renameSync(tmp, STATE);
};
const out = (kind, data) => fs.appendFileSync(OUTBOX, JSON.stringify({ at: new Date().toISOString(), kind, ...data }) + "\n");
function fault(service) {
  if (!FAULTS || !fs.existsSync(FAULTS)) return null;
  try {
    const all = JSON.parse(fs.readFileSync(FAULTS, "utf8"));
    const f = all[service];
    if (!f) return null;
    if (typeof f.times === "number") {
      if (f.times <= 0) return null;
      f.times--;
      fs.writeFileSync(FAULTS, JSON.stringify(all));
    }
    return f;
  } catch {
    return null;
  }
}
const json = (status, body, headers = {}) => ({ status, headers: { "content-type": "application/json", ...headers }, body: Buffer.from(JSON.stringify(body)) });

/* ---------- A1 ranges ---------- */
const colNum = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1; // "A" → 0
const colLetter = (i) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
function parseA1(range) {
  let tab, ref;
  const m = range.match(/^'((?:[^']|'')+)'!(.*)$/) || range.match(/^([^!]+)!(.*)$/);
  if (m) [tab, ref] = [m[1].replace(/''/g, "'"), m[2]];
  else [tab, ref] = [range, ""];
  const part = (p) => {
    const x = (p || "").match(/^([A-Z]*)(\d*)$/);
    if (!x) throw new Error("rig: bad A1 " + range);
    return { c: x[1] ? colNum(x[1]) : null, r: x[2] ? +x[2] : null };
  };
  const [a, b] = ref ? ref.split(":") : ["", ""];
  const s = part(a);
  const e = b === undefined ? s : part(b);
  return { tab, c1: s.c ?? 0, r1: s.r ?? 1, c2: e.c ?? Infinity, r2: e.r ?? Infinity };
}
function tabOf(state, tab) {
  const t = state.sheets[tab];
  if (!t) {
    const err = new Error(`Unable to parse range: ${tab}`);
    err.status = 400;
    throw err;
  }
  return t;
}
function readValues(state, range) {
  const { tab, c1, r1, c2, r2 } = parseA1(range);
  const t = tabOf(state, tab);
  const rows = [];
  const last = Math.min(r2, t.length);
  for (let r = r1; r <= last; r++) {
    const row = (t[r - 1] || []).slice(c1, c2 === Infinity ? undefined : c2 + 1).map((v) => (v == null ? "" : String(v)));
    while (row.length && row[row.length - 1] === "") row.pop();
    rows.push(row);
  }
  while (rows.length && rows[rows.length - 1].length === 0) rows.pop();
  return rows;
}
const entered = (v, raw) => (raw ? String(v) : String(v).replace(/^'/, ""));
function writeAt(state, range, values, raw) {
  const { tab, c1, r1 } = parseA1(range);
  const t = tabOf(state, tab);
  values.forEach((row, i) => {
    const r = r1 - 1 + i;
    while (t.length <= r) t.push([]);
    row.forEach((v, j) => {
      const c = c1 + j;
      while (t[r].length <= c) t[r].push("");
      t[r][c] = entered(v, raw);
    });
  });
  out("sheet-write", { range, values });
}

/* ---------- Google ---------- */
function google(method, url, body) {
  const u = new URL(url);
  if (u.hostname === "oauth2.googleapis.com" || u.hostname === "www.googleapis.com" && u.pathname.startsWith("/oauth2"))
    return json(200, { access_token: "rig-google-access", expires_in: 3600, token_type: "Bearer" });
  if (u.hostname === "sheets.googleapis.com") {
    const m = u.pathname.match(/^\/v4\/spreadsheets\/([^/:]+)(.*)$/);
    if (!m) return json(404, { error: { message: "rig: unknown sheets path" } });
    if (m[1] === LIVE_SHEET) {
      out("BLOCKED", { reason: "live sheet", url });
      throw new Error("rig: the app tried to reach the LIVE dashboard — blocked");
    }
    if (m[1] !== SHEET_ID) return json(404, { error: { message: "Requested entity was not found." } });
    const f = F;
    if (f && f.status) return json(f.status, { error: { code: f.status, message: f.message || "rig: injected Sheets error" } });
    const state = load();
    const rest = decodeURIComponent(m[2]);
    const data = body && body.length ? JSON.parse(body.toString("utf8")) : {};
    try {
      if (rest === "" && method === "GET") return json(200, { sheets: Object.keys(state.sheets).map((title) => ({ properties: { title } })) });
      if (rest === ":batchUpdate") {
        for (const r of data.requests || []) {
          if (r.addSheet) {
            const title = r.addSheet.properties.title;
            if (state.sheets[title]) return json(400, { error: { message: `A sheet with the name "${title}" already exists.` } });
            state.sheets[title] = [];
          }
        }
        save(state);
        return json(200, { replies: [] });
      }
      if (rest === "/values:batchUpdate") {
        const raw = data.valueInputOption === "RAW";
        for (const d of data.data) writeAt(state, d.range, d.values, raw);
        save(state);
        return json(200, { totalUpdatedCells: data.data.length });
      }
      let mm = rest.match(/^\/values\/(.+):clear$/);
      if (mm && method === "POST") {
        const { tab } = parseA1(mm[1]);
        state.sheets[tab] = [];
        save(state);
        out("sheet-clear", { range: mm[1] });
        return json(200, {});
      }
      mm = rest.match(/^\/values\/(.+):append$/);
      if (mm && method === "POST") {
        const { tab, c1 } = parseA1(mm[1]);
        const t = tabOf(state, tab);
        let last = t.length;
        while (last > 0 && !(t[last - 1] || []).some((v) => v !== "" && v != null)) last--;
        const row = last + 1;
        writeAt(state, `'${tab.replace(/'/g, "''")}'!${colLetter(c1)}${row}`, data.values, false);
        save(state);
        const w = data.values[0].length;
        return json(200, { updates: { updatedRange: `'${tab}'!${colLetter(c1)}${row}:${colLetter(c1 + w - 1)}${row}` } });
      }
      mm = rest.match(/^\/values\/(.+)$/);
      if (mm && method === "GET") return json(200, { range: mm[1], values: readValues(state, mm[1]) });
      if (mm && method === "PUT") {
        writeAt(state, mm[1], data.values, u.searchParams.get("valueInputOption") === "RAW");
        save(state);
        return json(200, {});
      }
    } catch (err) {
      return json(err.status || 400, { error: { message: err.message } });
    }
    return json(404, { error: { message: "rig: unhandled sheets call " + method + " " + rest } });
  }
  if (u.hostname === "www.googleapis.com" && (u.pathname.startsWith("/drive/") || u.pathname.startsWith("/upload/drive/"))) {
    const f = F;
    if (f && f.status) return json(f.status, { error: { message: "rig: injected Drive error" } });
    const state = load();
    state.drive = state.drive || {};
    const files = state.drive;
    if (u.pathname === "/drive/v3/files" && method === "GET") {
      const q = u.searchParams.get("q") || "";
      const name = q.match(/name='((?:[^'\\]|\\.)*)'/)?.[1]?.replace(/\\(.)/g, "$1");
      const parent = q.match(/'([\w-]+)' in parents/)?.[1];
      const wantFolder = q.includes("application/vnd.google-apps.folder");
      const hits = Object.entries(files)
        .filter(([, v]) => !!v.folder === wantFolder && v.name === name && !v.trashed && (!parent || (v.parents || []).includes(parent)))
        .map(([id]) => ({ id, webViewLink: `https://drive.google.com/file/d/${id}/view` }));
      return json(200, { files: hits });
    }
    if (u.pathname === "/drive/v3/files" && method === "POST") {
      const d = JSON.parse(body.toString("utf8"));
      const id = "rigfolder" + crypto.randomBytes(4).toString("hex");
      files[id] = { name: d.name, folder: true, parents: d.parents };
      save(state);
      return json(200, { id });
    }
    if (u.pathname.startsWith("/upload/drive/v3/files") && method === "POST") {
      const text = body.toString("latin1");
      const meta = JSON.parse(text.match(/\r\n\r\n(\{.*?\})\r\n--/s)[1]);
      // The file's own part comes after the metadata part (which is JSON too — so
      // look for its Content-Type only after the metadata).
      const afterMeta = text.indexOf("\r\n--", text.indexOf(JSON.stringify(meta).slice(0, 20)));
      const start = text.indexOf("\r\n\r\n", text.indexOf("Content-Type: " + meta.mimeType, afterMeta)) + 4;
      const end = text.lastIndexOf("\r\n--");
      const bytes = body.subarray(start, end);
      const id = "rigfile" + crypto.randomBytes(5).toString("hex");
      const dir = path.join(path.dirname(STATE), "drive");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, id + ".pdf"), bytes);
      files[id] = { name: meta.name, parents: meta.parents, size: bytes.length };
      save(state);
      out("drive-upload", { id, name: meta.name, parents: meta.parents, size: bytes.length });
      return json(200, { id, webViewLink: `https://drive.google.com/file/d/${id}/view` });
    }
    const pm = u.pathname.match(/^\/upload\/drive\/v3\/files\/([\w-]+)$/);
    if (pm && method === "PATCH") {
      if (!files[pm[1]]) return json(404, { error: { message: "File not found" } });
      fs.writeFileSync(path.join(path.dirname(STATE), "drive", pm[1] + ".pdf"), body);
      files[pm[1]].size = body.length;
      save(state);
      out("drive-replace", { id: pm[1], name: files[pm[1]].name, size: body.length });
      return json(200, { id: pm[1] });
    }
    const fm = u.pathname.match(/^\/drive\/v3\/files\/([\w-]+)$/);
    if (fm) {
      const file = files[fm[1]];
      if (!file) return json(404, { error: { message: "File not found" } });
      if (u.searchParams.get("alt") === "media") {
        const p = path.join(path.dirname(STATE), "drive", fm[1] + ".pdf");
        return { status: 200, headers: { "content-type": "application/pdf" }, body: fs.existsSync(p) ? fs.readFileSync(p) : Buffer.alloc(0) };
      }
      return json(200, { name: file.name, trashed: !!file.trashed });
    }
    return json(404, { error: { message: "rig: unhandled drive call" } });
  }
  return null;
}

/* ---------- QuickBooks ---------- */
function quickbooks(method, url, body) {
  const u = new URL(url);
  if (u.hostname === "developer.api.intuit.com") return json(404, {});
  if (u.hostname === "oauth.platform.intuit.com")
    return json(200, { access_token: "rig-qb-access", refresh_token: "rig-qb-refresh", expires_in: 3600, x_refresh_token_expires_in: 8640000, token_type: "bearer" });
  if (!/quickbooks\.api\.intuit\.com$/.test(u.hostname)) return null;
  if (u.hostname === "quickbooks.api.intuit.com") out("WARN", { reason: "app picked the REAL QuickBooks company in the rig", url });
  const f = F;
  if (f && f.status) return json(f.status, { Fault: { Error: [{ Message: "rig: injected", Detail: f.message || "injected QuickBooks failure" }] } }, { intuit_tid: "rig-tid" });
  const state = load();
  const qb = (state.qb = state.qb || { customers: [], items: [], invoices: [], next: 1000 });
  const p = u.pathname.replace(/^\/v3\/company\/[^/]+\//, "");
  const d = body && body.length ? JSON.parse(body.toString("utf8")) : {};
  const done = (b) => {
    save(state);
    return json(200, b);
  };
  if (p === "query") {
    const q = u.searchParams.get("query");
    let m;
    if ((m = q.match(/FROM Customer WHERE DisplayName = '((?:[^']|\\')*)'/))) return done({ QueryResponse: { Customer: qb.customers.filter((c) => c.DisplayName === m[1].replace(/\\'/g, "'")) } });
    if ((m = q.match(/FROM Item WHERE Name = '(.*)'/))) return done({ QueryResponse: { Item: qb.items.filter((c) => c.Name === m[1]) } });
    if (/FROM Account/.test(q)) return done({ QueryResponse: { Account: [{ Id: "79", Name: "Services", AccountType: "Income" }] } });
    if (/FROM Invoice/.test(q)) return done({ QueryResponse: { Invoice: [...qb.invoices].reverse().slice(0, 100) } });
    return done({ QueryResponse: {} });
  }
  if (p === "customer" && method === "POST") {
    const c = { Id: String(qb.next++), SyncToken: "0", ...d };
    qb.customers.push(c);
    out("qb", { what: "create customer", body: d });
    return done({ Customer: c });
  }
  if (p === "item" && method === "POST") {
    const c = { Id: String(qb.next++), SyncToken: "0", ...d };
    qb.items.push(c);
    return done({ Item: c });
  }
  if (p === "invoice" && method === "POST") {
    const total = (d.Line || []).reduce((s, l) => s + (+l.Amount || 0), 0);
    const inv = { Id: String(qb.next++), SyncToken: "0", DocNumber: d.DocNumber, TotalAmt: total, Balance: total, ...d };
    qb.invoices.push(inv);
    out("qb", { what: "create invoice", body: d, total });
    return done({ Invoice: inv });
  }
  let m = p.match(/^invoice\/(\w+)\/send$/);
  if (m) {
    const inv = qb.invoices.find((i) => i.Id === m[1]);
    out("email", { via: "QuickBooks invoice send", to: u.searchParams.get("sendTo") || inv?.BillEmail?.Address || "(customer's QuickBooks email)", invoice: inv });
    return done({ Invoice: inv });
  }
  m = p.match(/^invoice\/(\w+)$/);
  if (m) {
    const inv = qb.invoices.find((i) => i.Id === m[1]);
    if (!inv) return json(400, { Fault: { Error: [{ Message: "Object Not Found", Detail: `Invoice ${m[1]} not found` }] } }, { intuit_tid: "rig-tid" });
    return done({ Invoice: { ...inv, InvoiceLink: "https://rig.example/pay/" + inv.Id } });
  }
  return json(400, { Fault: { Error: [{ Message: "rig: unhandled QuickBooks call " + p }] } });
}

/* ---------- Calendly ---------- */
function calendly(method, url, body) {
  const u = new URL(url);
  if (u.hostname !== "api.calendly.com") return null;
  const f = F;
  if (f && f.status) return json(f.status, { title: "rig", message: "injected Calendly failure" });
  const state = load();
  const cal = state.calendly || {};
  if (method !== "GET") out("calendly-write", { method, path: u.pathname, body: body && body.toString("utf8") });
  if (u.pathname === "/users/me") return json(200, { resource: cal.me || { uri: "https://api.calendly.com/users/RIG", timezone: "America/Chicago", name: "Rig Robert" } });
  // Bookings: state.calendly.events = [{ uri, status: "active"|"canceled", start_time, created_at, invitees: [...] }]
  if (u.pathname === "/scheduled_events") {
    const status = u.searchParams.get("status"), min = Date.parse(u.searchParams.get("min_start_time") || "1970-01-01");
    const collection = (cal.events || []).filter((e) => e.status === status && Date.parse(e.start_time) >= min).map(({ invitees, ...e }) => e);
    return json(200, { collection, pagination: { next_page: null } });
  }
  const evInv = u.pathname.match(/^\/scheduled_events\/([\w-]+)\/invitees$/);
  if (evInv) {
    const ev = (cal.events || []).find((e) => e.uri.endsWith("/" + evInv[1]));
    return json(200, { collection: ev ? ev.invitees : [], pagination: { next_page: null } });
  }
  const key = u.pathname.replace(/^\//, "");
  const hit = cal[key];
  if (hit) return json(200, hit);
  if (/\/invitees$/.test(u.pathname)) return json(200, cal.invitees?.[u.pathname] || { collection: [], pagination: { next_page: null } });
  return json(200, { collection: [], pagination: { next_page: null } });
}

/* ---------- Anthropic ---------- */
function anthropic(method, url, body) {
  const u = new URL(url);
  if (u.hostname !== "api.anthropic.com") return null;
  if (u.pathname.startsWith("/v1/models")) return json(200, { data: [{ id: "rig" }] });
  const d = body && body.length ? JSON.parse(body.toString("utf8")) : {};
  out("assistant", { lastUser: JSON.stringify(d.messages?.[d.messages.length - 1]).slice(0, 400) });
  return json(200, { id: "rig", type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "Rig assistant: OK." }] });
}

/* ---------- web push (decrypted so tests can read the alert text) ---------- */
function push(method, url, body, headers) {
  const u = new URL(url);
  if (!/(^|\.)push\.rig\.test$|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com/.test(u.hostname)) return null;
  const f = F;
  if (f && f.status) return { status: f.status, headers: {}, body: Buffer.from("rig: injected push failure") };
  const state = load();
  const sub = (state.pushKeys || {})[url];
  let text = null;
  if (sub && body && body.length) {
    try {
      text = decryptAes128gcm(body, sub.privateKey, sub.publicKey, sub.auth);
    } catch (e) {
      text = "(couldn't decrypt: " + e.message + ")";
    }
  }
  out("push", { endpoint: url, text, ttl: headers?.ttl ?? headers?.TTL });
  if (sub && sub.gone) return { status: 410, headers: {}, body: Buffer.from("gone") };
  return { status: 201, headers: {}, body: Buffer.alloc(0) };
}
// RFC 8291 / 8188 decryption of a web-push body.
function hkdf(salt, ikm, info, len) {
  return Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, len));
}
function decryptAes128gcm(body, privB64, pubB64, authB64) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const serverPub = body.subarray(21, 21 + idlen);
  const data = body.subarray(21 + idlen);
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from(privB64, "base64url"));
  const shared = ecdh.computeSecret(serverPub);
  const uaPub = Buffer.from(pubB64, "base64url");
  const ikm = hkdf(Buffer.from(authB64, "base64url"), shared, Buffer.concat([Buffer.from("WebPush: info\0"), uaPub, serverPub]), 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
  let end = plain.length - 1;
  while (end > 0 && plain[end] === 0) end--;
  return plain.subarray(0, end).toString("utf8"); // drop the padding delimiter (0x02)
}

// Which fault entry applies to a request (RIG_FAULTS keys).
function serviceOf(u) {
  if (u.hostname === "sheets.googleapis.com") return "sheets";
  if (u.hostname === "www.googleapis.com" && /drive/.test(u.pathname)) return "drive";
  if (/googleapis\.com$/.test(u.hostname)) return "google-auth";
  if (/intuit\.com$/.test(u.hostname)) return "qb";
  if (u.hostname === "api.calendly.com") return "calendly";
  if (u.hostname === "api.anthropic.com") return "assistant";
  return "push";
}
let F = null; // the fault for the request being handled
async function handle(method, url, body, headers) {
  const u = new URL(url);
  F = fault(serviceOf(u));
  const f = F;
  if (f && f.delayMs) await new Promise((res) => setTimeout(res, f.delayMs));
  if (f && f.hang) await new Promise(() => {});
  for (const h of [google, quickbooks, calendly, anthropic, push]) {
    F = f;
    const r = h(method, url, body, headers);
    if (r) return r;
  }
  out("BLOCKED", { reason: "unknown host", method, url });
  throw new Error("rig: blocked outbound request to " + u.host);
}

module.exports = { handle, parseA1, readValues, colLetter, colNum, LIVE_SHEET, decryptAes128gcm };
