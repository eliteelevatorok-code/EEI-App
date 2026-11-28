import { createHash, timingSafeEqual } from "node:crypto";
import { getPushConfig } from "@/lib/push";

// The Make automation calls a few public endpoints on its schedule
// (/api/push/run, /api/invoice/run, /api/switches/master). They're reachable
// without a login, so each one must carry the secret `pushRunSecret` (kept in the
// dashboard's private Config tab; only the Make scenarios know it) in an
// `x-scheduler-key` header. A header, not ?key= in the address, because
// addresses get written into server and Make logs.
// Returns a 403 response to send back when the key is wrong, or null when it's good.
export async function rejectUnlessScheduler(req: Request): Promise<Response | null> {
  const key = req.headers.get("x-scheduler-key") ?? "";
  const { runSecret, runSecretNext } = await getPushConfig();
  // During a key rotation the next key is accepted too (both compared, always).
  const ok = !!key && [runSecret, runSecretNext].filter(Boolean).map((s) => sameSecret(key, s)).includes(true);
  if (!runSecret || !ok) return Response.json({ error: "forbidden" }, { status: 403 });
  return null;
}

// Compare in constant time (hash both, so different lengths don't leak either).
const digest = (s: string) => createHash("sha256").update(s).digest();
export const sameSecret = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
