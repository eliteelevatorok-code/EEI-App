// Make "daily lifecycle" simulator (round 2 of the stress test). Replays a Make
// blueprint export (read-only) against the RUNNING RIG: the master-switch call,
// the sheet read, every router route's filter, then each route's modules —
// Gmail sends are captured (to / subject / body / attachment name) instead of
// sent, sheet updates are applied to the rig sheet, and HTTP calls go to the rig
// (eeireports.sbs → 127.0.0.1:3105, scheduler key → the rig's fake key).
//
//   node tests/rig/make-sim.mjs <blueprint.json> [--ticks N] [--hourly] [--json out.json]
//
// Modelled on Make's documented behaviour; assumptions are marked ASSUME.
import { readFileSync, writeFileSync } from "node:fs";
import { BASE, KEY, state, saveState } from "./lib.mjs";

// ---------- tiny Make-expression evaluator ----------
function tokenize(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"') { let j = i + 1, v = ""; while (j < s.length && s[j] !== '"') v += s[j++]; out.push({ t: "str", v }); i = j + 1; continue; }
    if (/[0-9]/.test(c)) {
      let j = i; while (j < s.length && /[0-9]/.test(s[j])) j++;
      // a reference like 100.`6` or 101.data.run (module id, then a path)
      if (s[j] === "." && (s[j + 1] === "`" || /[a-zA-Z_]/.test(s[j + 1] ?? ""))) {
        const parts = [s.slice(i, j)];
        let k = j;
        while (s[k] === ".") {
          k++;
          if (s[k] === "`") { const e = s.indexOf("`", k + 1); parts.push(s.slice(k + 1, e)); k = e + 1; }
          else { let e = k; while (e < s.length && /[\w]/.test(s[e])) e++; parts.push(s.slice(k, e)); k = e; }
        }
        out.push({ t: "ref", v: parts }); i = k; continue;
      }
      if (s[j] === "." && /[0-9]/.test(s[j + 1] ?? "")) { j++; while (j < s.length && /[0-9]/.test(s[j])) j++; }
      out.push({ t: "num", v: Number(s.slice(i, j)) }); i = j; continue;
    }
    if (/[a-zA-Z_]/.test(c)) { let j = i; while (j < s.length && /[\w]/.test(s[j])) j++; out.push({ t: "id", v: s.slice(i, j) }); i = j; continue; }
    if (s.startsWith("!=", i) || s.startsWith("<=", i) || s.startsWith(">=", i)) { out.push({ t: "op", v: s.slice(i, i + 2) }); i += 2; continue; }
    out.push({ t: "op", v: c }); i++;
  }
  return out;
}
function parse(tokens) {
  let p = 0;
  const peek = () => tokens[p], next = () => tokens[p++];
  function primary() {
    const t = next();
    if (!t) throw new Error("unexpected end");
    if (t.t === "str" || t.t === "num") return { k: "lit", v: t.v };
    if (t.t === "ref") return { k: "ref", v: t.v };
    if (t.t === "id") {
      if (peek()?.v === "(") {
        next(); const args = [];
        if (peek()?.v !== ")") { args.push(expr()); while (peek()?.v === ";") { next(); args.push(expr()); } }
        next(); return { k: "call", f: t.v, args };
      }
      return { k: "id", v: t.v };
    }
    if (t.v === "(") { const e = expr(); next(); return e; }
    if (t.v === "-") return { k: "bin", o: "-", l: { k: "lit", v: 0 }, r: primary() };
    throw new Error("bad token " + JSON.stringify(t));
  }
  function add() { let l = primary(); while (["+", "-"].includes(peek()?.v)) { const o = next().v; l = { k: "bin", o, l, r: primary() }; } return l; }
  function expr() { let l = add(); while (["<", ">", "=", "!=", "<=", ">="].includes(peek()?.v)) { const o = next().v; l = { k: "bin", o, l, r: add() }; } return l; }
  const e = expr();
  return e;
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
class MakeError extends Error {}
// ASSUME: text dates are read as M/D/YYYY or ISO (Make's own parsing of sheet text); anything else is invalid.
function toDate(v) {
  if (v instanceof Date) return v;
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) { const d = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2], 6)); return d.getUTCMonth() === +m[1] - 1 ? d : null; }
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) { const d = new Date(s.length === 10 ? s + "T06:00:00Z" : s); return isNaN(d) ? null : d; }
  return null;
}
function fmtDate(d, f) {
  const c = new Date(d.getTime() - 6 * 3600e3); // ASSUME: scenario time zone America/Chicago (UTC-6 in Nov)
  const p2 = (n) => String(n).padStart(2, "0");
  const T = { YYYY: c.getUTCFullYear(), MMM: MON[c.getUTCMonth()], MM: p2(c.getUTCMonth() + 1), M: c.getUTCMonth() + 1, DD: p2(c.getUTCDate()), D: c.getUTCDate(), HH: p2(c.getUTCHours()), mm: p2(c.getUTCMinutes()), ss: p2(c.getUTCSeconds()) };
  return f.replace(/YYYY|MMM|MM|M|DD|D|HH|mm|ss/g, (t) => String(T[t]));
}
function evalNode(n, ctx) {
  switch (n.k) {
    case "lit": return n.v;
    case "ref": { let v = ctx.refs[n.v[0]]; for (const part of n.v.slice(1)) v = v == null ? undefined : v[part]; return v ?? ""; }
    case "id": if (n.v === "now") return ctx.now; if (n.v === "true") return true; if (n.v === "false") return false; return "";
    case "bin": {
      const a = evalNode(n.l, ctx), b = evalNode(n.r, ctx);
      const num = (x) => (x instanceof Date ? x.getTime() : Number(x));
      if (n.o === "+") return typeof a === "number" && typeof b === "number" ? a + b : String(a) + String(b);
      if (n.o === "-") return num(a) - num(b);
      if (n.o === "=") return String(a) === String(b);
      if (n.o === "!=") return String(a) !== String(b);
      return { "<": num(a) < num(b), ">": num(a) > num(b), "<=": num(a) <= num(b), ">=": num(a) >= num(b) }[n.o];
    }
    case "call": {
      const A = n.args.map((x) => () => evalNode(x, ctx));
      switch (n.f) {
        case "if": return A[0]() ? A[1]() : A[2] ? A[2]() : "";
        case "ifempty": { const v = A[0](); return v === "" || v == null ? A[1]() : v; }
        case "lower": return String(A[0]()).toLowerCase();
        case "contains": return String(A[0]()).includes(String(A[1]()));
        case "replace": {
          // Make: a pattern written /…/flags is a regular expression; otherwise plain text (first match only, like Make).
          const pat = String(A[1]()), rx = pat.match(/^\/(.*)\/([gimsu]*)$/s);
          return rx ? String(A[0]()).replace(new RegExp(rx[1], rx[2]), String(A[2]())) : String(A[0]()).replace(pat, String(A[2]()));
        }
        case "length": return String(A[0]()).length;
        case "substring": return String(A[0]()).substring(Number(A[1]()), A[2] ? Number(A[2]()) : undefined);
        case "encodeURL": return encodeURIComponent(String(A[0]()));
        case "max": return Math.max(...A.map((f) => Number(f())));
        case "parseNumber": { const v = Number(String(A[0]()).replace(/,/g, "")); if (isNaN(v)) throw new MakeError(`parseNumber: "${A[0]()}" isn't a number`); return v; }
        case "parseDate": { const v = A[0](); const d = toDate(v); if (!d) throw new MakeError(`parseDate: "${v}" can't be read as ${A[1] ? A[1]() : "a date"}`); return d; }
        case "formatDate": { const d = toDate(A[0]()); if (!d) throw new MakeError(`formatDate: not a date`); return fmtDate(d, String(A[1]())); }
        case "addDays": { const d = toDate(A[0]()); if (!d) throw new MakeError("addDays: not a date"); return new Date(d.getTime() + Number(A[1]()) * 864e5); }
        case "addYears": { const d = toDate(A[0]()); if (!d) throw new MakeError("addYears: not a date"); const x = new Date(d); x.setUTCFullYear(x.getUTCFullYear() + Number(A[1]())); return x; }
        default: throw new Error("unsupported function " + n.f);
      }
    }
  }
}
// "{{…}}" templates → string (a template that is exactly one {{…}} keeps its type).
function render(tpl, ctx) {
  if (typeof tpl !== "string") return tpl;
  const one = tpl.match(/^\{\{([\s\S]*)\}\}$/);
  if (one && !one[1].includes("{{")) return evalNode(parse(tokenize(one[1])), ctx);
  return tpl.replace(/\{\{([\s\S]*?)\}\}/g, (_, e) => {
    const v = evalNode(parse(tokenize(e)), ctx);
    return v instanceof Date ? v.toISOString() : String(v ?? "");
  });
}
// Filter: outer list = OR of groups, each group = AND of conditions.
function passes(filter, ctx) {
  if (!filter) return true;
  return filter.conditions.some((group) => group.every((c) => {
    const a = render(c.a, ctx), b = render(c.b ?? "", ctx);
    switch (c.o) {
      case "text:equal": return String(a) === String(b);
      case "text:notequal": return String(a) !== String(b);
      case "number:equal": return Number(a) === Number(b);
      case "date:less": { const x = toDate(a), y = toDate(b); return !!x && !!y && x < y; } // ASSUME: unreadable date → false
      default: throw new Error("unsupported operator " + c.o);
    }
  }));
}

// ---------- the run ----------
const args = process.argv.slice(2);
const bpPath = args[0];
if (!bpPath) { console.error("usage: make-sim.mjs <blueprint.json> [--ticks N] [--json out]"); process.exit(2); }
const ticks = Number(args[args.indexOf("--ticks") + 1] || 1) || 1;
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const bp = JSON.parse(readFileSync(bpPath, "utf8"));
const mods = bp.modules ?? bp.flow;
const byId = new Map(mods.map((m) => [m.id, m]));
const after = (id) => mods.find((m) => String(m.follows) === String(id));
const errHandler = (id) => mods.find((m) => m.parent?.moduleId === id && m.parent.kind === "errorHandler");
const routes = mods.filter((m) => m.parent?.kind === "route").sort((a, b) => a.parent.index - b.parent.index);

const toRig = (url) => url.replace(/^https:\/\/eeireports\.sbs/, BASE);
async function http(m, ctx) {
  const mp = m.config.mapper;
  const url = toRig(render(mp.url, ctx));
  if (!url.startsWith(BASE)) throw new Error("sim: refusing to call " + url.slice(0, 40));
  const headers = {};
  for (const h of mp.headers ?? []) headers[h.name] = h.name.toLowerCase() === "x-scheduler-key" ? KEY["x-scheduler-key"] : render(h.value, ctx);
  const res = await fetch(url, { method: (mp.method || "get").toUpperCase(), headers, body: mp.method === "post" ? render(mp.data ?? "", ctx) : undefined });
  const ct = res.headers.get("content-type") || "";
  const data = ct.includes("json") ? await res.json() : ct.includes("pdf") ? `<pdf ${(await res.arrayBuffer()).byteLength} bytes>` : await res.text();
  // ASSUME: Make's HTTP module doesn't error on 4xx/5xx unless "Evaluate all states as errors" is on (it isn't here: handleErrors false).
  return { statusCode: res.status, data, url: url.replace(BASE, "") };
}

const log = [];
for (let tick = 1; tick <= ticks; tick++) {
  const now = new Date();
  const master = await http(byId.get(101), { refs: {}, now });
  // --hourly: pretend this check is at the top of a working hour (the app only
  // says normal=Yes 7:00–18:14 Central, minutes 0–14).
  if (args.includes("--hourly") && master.data?.master === "On") master.data = { ...master.data, normal: "Yes", run: "Yes" };
  const refs0 = { 101: master };
  const ev = (kind, o) => log.push({ tick, kind, ...o });
  ev("master", { answer: master.data });
  const reader = byId.get(100);
  if (!passes(reader.filter, { refs: refs0, now })) { ev("stop", { why: "run != Yes" }); continue; }
  const sheet = state().sheets.Elevators;
  const bundles = sheet.slice(1).map((r, i) => ({ ...Object.fromEntries(r.map((v, j) => [String(j), String(v ?? "")])), __ROW_NUMBER__: i + 2 }))
    .filter((b) => Object.keys(b).some((k) => k !== "__ROW_NUMBER__" && b[k] !== "")); // ASSUME: filterRows skips fully blank rows
  for (const b of bundles) {
    for (const first of routes) {
      const ctx = { refs: { ...refs0, 100: b }, now };
      let ok;
      try { ok = passes(first.filter, ctx); } catch (e) { ev("filter-error", { row: b.__ROW_NUMBER__, okla: b["0"], route: first.filter?.name, error: e.message }); continue; }
      if (!ok) continue;
      for (let m = first; m; m = after(m.id)) {
        if (m !== first && m.filter && !passes(m.filter, ctx)) break;
        try {
          if (m.module === "google-email:sendAnEmail") {
            const mp = m.config.mapper;
            const to = (mp.to ?? []).map((t) => String(render(t, ctx)));
            const mail = { row: b.__ROW_NUMBER__, okla: b["0"], route: first.filter?.name, module: m.id, to, subject: String(render(mp.subject, ctx)),
              body: String(render(mp.content ?? "", ctx)), attachments: (mp.attachments ?? []).map((a) => String(render(a.filename, ctx))) };
            // ASSUME: Gmail refuses an empty or malformed recipient → the module errors.
            if (!to.length || to.some((t) => !/^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i.test(t.trim()))) throw new MakeError(`Gmail: invalid recipient ${JSON.stringify(to)}`);
            ev("email", mail);
          } else if (m.module === "google-sheets:updateRow") {
            const row = Number(render(m.config.mapper.rowNumber, ctx));
            const vals = Object.fromEntries(Object.entries(m.config.mapper.values).map(([k, v]) => [k, String(render(v, ctx) instanceof Date ? render(v, ctx).toISOString() : render(v, ctx))]));
            const s = state(); const r = s.sheets.Elevators[row - 1] ?? (s.sheets.Elevators[row - 1] = []);
            for (const [k, v] of Object.entries(vals)) r[+k] = v;
            saveState(s);
            ev("sheet-write", { row, okla: b["0"], route: first.filter?.name, values: vals });
          } else if (m.module === "http:ActionSendData") {
            const out = await http(m, ctx);
            ctx.refs[m.id] = out;
            ev("http", { row: b.__ROW_NUMBER__, okla: b["0"], route: first.filter?.name, url: out.url, status: out.statusCode, data: typeof out.data === "string" ? out.data.slice(0, 200) : out.data });
          } else if (m.module === "builtin:Ignore") { /* nothing */ }
          else ev("unsupported", { module: m.module });
        } catch (e) {
          const h = errHandler(m.id);
          ev("module-error", { row: b.__ROW_NUMBER__, okla: b["0"], route: first.filter?.name, module: m.id, error: e.message, handler: h ? "push/problem" : "none" });
          if (h) { const out = await http(h, ctx).catch((x) => ({ statusCode: 0, data: String(x) })); ev("problem-call", { status: out.statusCode, data: out.data }); }
          break; // the route stops at an error (Ignore handler → the run carries on)
        }
      }
    }
  }
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(log, null, 1));
for (const e of log) {
  if (e.kind === "email") console.log(`EMAIL t${e.tick} row ${e.row} OK#${e.okla} [${e.route}] to=${e.to.join(",")} | ${e.subject}${e.attachments.length ? " | att: " + e.attachments.join(",") : ""}`);
  else if (e.kind === "master") console.log(`MASTER t${e.tick}`, JSON.stringify(e.answer));
  else console.log(`${e.kind.toUpperCase()} t${e.tick}`, JSON.stringify({ ...e, tick: undefined, kind: undefined }).slice(0, 300));
}
