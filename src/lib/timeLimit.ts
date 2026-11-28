// Hard time limits for every call the server makes to another service (Google,
// QuickBooks, Calendly, the phones' push service). Without them, one slow answer
// from Google kept a request hanging for minutes (Nov 13–15, 2026): Make gave up
// after up to 11 minutes, marked the run failed, and the alerts piled up. With
// them, a slow service fails within seconds and the next scheduled check tries
// again. The error text contains "timed out" so alerts say it in plain words.

export const LIMIT = {
  googleSignIn: 10_000, // the robot account's (or Robert's) Google sign-in
  sheets: 10_000, // one Google Sheets read or write (normally well under a second)
  drive: 15_000, // one Google Drive lookup or download
  driveUpload: 45_000, // saving a finished report PDF
  quickbooks: 30_000, // one QuickBooks call (creating an invoice can be slow)
  calendly: 15_000,
  push: 10_000, // one phone notification
} as const;

export class TimeLimitError extends Error {
  constructor(what: string, ms: number) {
    super(`${what} timed out after ${Math.round(ms / 1000)}s`);
    this.name = "TimeLimitError";
  }
}

// Wait for `work`, but give up after `ms`. The work itself can't always be
// cancelled; this only makes sure the caller stops waiting for it.
export function withTimeLimit<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeLimitError(what, ms)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

// fetch with a time limit covering the whole answer (headers and body). The
// request is cancelled at the limit. Returns a Response whose body is already
// read, so callers' .json()/.text() can't hang afterwards.
export async function timedFetch(url: string, init: RequestInit, ms: number, what: string): Promise<Response> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const res = await fetch(url, { ...init, signal: stop.signal });
    const body = await res.arrayBuffer();
    const empty = [204, 205, 304].includes(res.status);
    return new Response(empty ? null : body, { status: res.status, statusText: res.statusText, headers: res.headers });
  } catch (err) {
    if (stop.signal.aborted) throw new TimeLimitError(what, ms);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
