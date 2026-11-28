// Small in-memory limiters (per server instance). They are a first line, not a
// wall: the public pages opened from emails (/po, /maint, /pay, /api/report,
// /api/pagelog, /api/push/ack) need no login, and each request reads the whole
// Elevators tab. Google allows ~60 reads a minute for the whole app, so one
// script hammering those pages could stall the app AND the automation, and set
// off a storm of "Google is busy" alerts (stress test, 2026-11-28). A real
// customer opens a page a few times; 30 a minute from one address is far above
// that. (Platform-level limits, e.g. Vercel's firewall, would be the wall.)
export class SlidingLimit {
  private hits = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number, private maxKeys = 5000) {}

  // true = allowed (and counted); false = over the limit.
  take(key: string, now = Date.now()): boolean {
    const since = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (list.length >= this.max) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > this.maxKeys) this.prune(since);
    return true;
  }

  private prune(since: number) {
    for (const [k, v] of this.hits) if (!v.some((t) => t > since)) this.hits.delete(k);
    // Still too many (a flood of addresses): forget the oldest half rather than grow without end.
    if (this.hits.size > this.maxKeys) [...this.hits.keys()].slice(0, this.hits.size >> 1).forEach((k) => this.hits.delete(k));
  }
}

// The caller's address as Vercel reports it.
export function clientIp(headers: Headers): string {
  return (headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || headers.get("x-real-ip") || "unknown";
}
