// Loaded into the app's server process ONLY by the test rig
// (NODE_OPTIONS=--require tests/rig/preload.cjs). Sends every outbound request —
// global fetch and Node's http/https (used by Google's library and web-push) — to
// the fakes in fakes.cjs. Requests to this machine itself pass through.
"use strict";
if (process.env.VERCEL) throw new Error("rig: never load the test rig on Vercel");
const http = require("node:http");
const https = require("node:https");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const { handle } = require("./fakes.cjs");

const local = (host) => /^(localhost|127\.0\.0\.1|\[?::1\]?|0\.0\.0\.0)$/.test(host || "");

const realFetch = globalThis.fetch;
globalThis.fetch = async function rigFetch(input, init) {
  const req = new Request(input, init);
  const u = new URL(req.url);
  if (local(u.hostname)) return realFetch(input, init);
  const body = Buffer.from(await req.arrayBuffer());
  const work = handle(req.method, req.url, body, Object.fromEntries(req.headers));
  const signal = init?.signal || req.signal;
  const r = await (signal
    ? Promise.race([work, new Promise((_, rej) => signal.addEventListener("abort", () => rej(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }))))])
    : work);
  return new Response([204, 205, 304].includes(r.status) ? null : r.body, { status: r.status, headers: r.headers });
};

function fakeRequest(proto, realRequest) {
  return function request(a, b, c) {
    let opts = {};
    let cb;
    if (typeof a === "string" || a instanceof URL) {
      const u = new URL(a);
      opts = { protocol: u.protocol, hostname: u.hostname, port: u.port, path: u.pathname + u.search };
      if (typeof b === "function") cb = b;
      else {
        opts = { ...opts, ...(b || {}) };
        cb = c;
      }
    } else {
      opts = a || {};
      cb = b;
    }
    const host = opts.hostname || (opts.host || "").replace(/:\d+$/, "");
    if (local(host)) return realRequest.apply(this, arguments);
    const url = `${opts.protocol || proto}//${host}${opts.port && ![80, 443, "80", "443"].includes(opts.port) ? ":" + opts.port : ""}${opts.path || "/"}`;
    const req = new EventEmitter();
    const chunks = [];
    const headers = {};
    for (const [k, v] of Object.entries(opts.headers || {})) headers[k.toLowerCase()] = v;
    let ended = false;
    let aborted = false;
    Object.assign(req, {
      method: (opts.method || "GET").toUpperCase(),
      path: opts.path,
      writable: true,
      setHeader: (k, v) => (headers[k.toLowerCase()] = v),
      getHeader: (k) => headers[k.toLowerCase()],
      removeHeader: (k) => delete headers[k.toLowerCase()],
      setTimeout() { return req; },
      setNoDelay() {},
      setSocketKeepAlive() {},
      flushHeaders() {},
      write(chunk, enc, done) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof enc === "string" ? enc : "utf8"));
        if (typeof enc === "function") enc();
        else if (typeof done === "function") done();
        return true;
      },
      end(chunk, enc, done) {
        if (ended) return req;
        if (typeof chunk === "function") [chunk, done] = [null, chunk];
        if (chunk) req.write(chunk, enc);
        ended = true;
        handle(req.method, url, Buffer.concat(chunks), headers).then(
          (r) => {
            if (aborted) return;
            const res = Readable.from(r.body && r.body.length ? [r.body] : []);
            res.statusCode = r.status;
            res.statusMessage = http.STATUS_CODES[r.status] || "";
            res.headers = { ...Object.fromEntries(Object.entries(r.headers || {}).map(([k, v]) => [k.toLowerCase(), v])), "content-length": String(r.body ? r.body.length : 0) };
            res.rawHeaders = Object.entries(res.headers).flat();
            res.httpVersion = "1.1";
            res.setTimeout = () => res;
            if (cb) cb(res);
            req.emit("response", res);
          },
          (err) => !aborted && req.emit("error", err),
        );
        if (typeof done === "function") done();
        return req;
      },
      abort() { aborted = true; req.emit("abort"); },
      destroy(err) { aborted = true; if (err) req.emit("error", err); req.emit("close"); return req; },
    });
    return req;
  };
}
for (const [mod, proto] of [[http, "http:"], [https, "https:"]]) {
  const real = mod.request;
  mod.request = fakeRequest(proto, real);
  mod.get = function get() {
    const r = mod.request.apply(this, arguments);
    r.end();
    return r;
  };
}
require("node:module").syncBuiltinESMExports();
console.log("[rig] outbound requests are faked — nothing leaves this machine");
