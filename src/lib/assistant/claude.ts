import { SYSTEM_PROMPT } from "@/lib/assistant/prompt";
import { TOOLS } from "@/lib/assistant/tools";

// One call to Anthropic's Messages API with the assistant's tools and
// instructions. The API key is Robert's own. He enters it himself as the
// ANTHROPIC_API_KEY environment variable in the Vercel project settings — the
// app has no screen or endpoint that accepts it, and it never leaves the server.

export const MODEL = process.env.ASSISTANT_MODEL ?? "claude-sonnet-5-5";
// If Anthropic retires that model, the assistant switches (once, then remembers)
// to ASSISTANT_FALLBACK_MODEL, or else the newest Sonnet Anthropic lists, so a
// retirement notice nobody saw can't silently switch the assistant off.
let activeModel = MODEL;
export const currentModel = () => activeModel;
export function _resetModelForTests() { activeModel = MODEL; }
// The longest one answer may take; the route passes its own deadline so all the
// back-and-forth rounds together fit inside the server's 60-second limit.
export const CALL_TIMEOUT_MS = 45_000;
// Local testing only: point at a stand-in server with a stand-in key, so the
// loop can be exercised without a real Anthropic account. Ignored on the live site.
const DEV = process.env.NODE_ENV !== "production";
export const API_BASE = (DEV && process.env.ASSISTANT_TEST_BASE) || "https://api.anthropic.com";

export type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };
export type Msg = { role: "user" | "assistant"; content: string | Block[] };

export async function getKey(): Promise<string> {
  if (DEV && process.env.ASSISTANT_TEST_BASE) return "sk-ant-local-test-key";
  return process.env.ANTHROPIC_API_KEY ?? "";
}

// Is the assistant REALLY connected? Having a key isn't enough — it could be
// cancelled. Asks Anthropic (its free model list call, no charge) and remembers
// the answer for 10 minutes. { connected, reason } — reason says why not, in
// plain words. If Anthropic can't be reached right now, it doesn't cry wolf.
let checked: { at: number; connected: boolean; reason: string } | null = null;
export async function keyStatus(): Promise<{ connected: boolean; reason: string }> {
  const key = await getKey();
  if (!key) return { connected: false, reason: "The Anthropic key hasn't been added to the app's Vercel settings." };
  if (DEV && process.env.ASSISTANT_TEST_BASE) return { connected: true, reason: "" };
  if (checked && Date.now() - checked.at < 10 * 60 * 1000) return { connected: checked.connected, reason: checked.reason };
  try {
    const res = await fetch(`${API_BASE}/v1/models?limit=1`, { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } });
    const bad = res.status === 401 || res.status === 403;
    checked = { at: Date.now(), connected: !bad, reason: bad ? "Anthropic didn't accept the saved key — it may have been cancelled. Put a working key in the app's Vercel settings." : "" };
    return { connected: checked.connected, reason: checked.reason };
  } catch {
    return { connected: true, reason: "" };
  }
}

// A friendly message for the person when the call fails.
export class AssistantError extends Error {}
// Anthropic refused the conversation itself (400) — usually something saved in
// an old chat it no longer accepts. The route retries with a cleaned-up chat.
export class BadChatError extends AssistantError {}

// `looking`: the elevator the person has open in the app, if any.
// The configured model doesn't exist (any more) — Anthropic answers 404, or 400 naming the model.
function modelGone(status: number, detail: string): boolean {
  return status === 404 || (status === 400 && /model/i.test(detail) && /not.?found|does not exist|invalid|deprecated|retired/i.test(detail));
}

async function pickFallback(key: string, gone: string): Promise<string | null> {
  const env = process.env.ASSISTANT_FALLBACK_MODEL;
  if (env && env !== gone) return env;
  try {
    const res = await fetch(`${API_BASE}/v1/models?limit=50`, { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const ids = (((await res.json()) as { data?: { id: string }[] }).data ?? []).map((m) => m.id).filter((id) => id !== gone);
    // Anthropic lists the newest models first.
    return ids.find((id) => /sonnet/i.test(id)) ?? ids[0] ?? null;
  } catch {
    return null;
  }
}

export async function callClaude(messages: Msg[], looking?: string, deadline?: number): Promise<{ content: Block[]; stop_reason: string }> {
  const key = await getKey();
  if (!key) throw new AssistantError("The assistant isn't connected yet — the Anthropic key hasn't been added to the app's Vercel settings.");
  const today = new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "long", year: "numeric", month: "long", day: "numeric" });

  const body = (model: string) => JSON.stringify({
    model,
    max_tokens: 1500,
    // The instructions + tool list are the same every time → cached (the
    // cache mark on the first block covers the tools too, which come before it).
    system: [
      { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
      { type: "text", text: `Today is ${today} (Oklahoma time).${looking ? ` The person has ${looking} open in the app right now — when they say "it" or "this one", they mean that elevator.` : ""}` },
    ],
    tools: TOOLS,
    messages,
  });

  const end = Math.min(deadline ?? Infinity, Date.now() + CALL_TIMEOUT_MS);
  // One retry when Anthropic is briefly busy (429 / 529 / 5xx); one switch to a
  // fallback model when the configured one is gone.
  let switched = false;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${API_BASE}/v1/messages`, {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: body(activeModel),
        signal: AbortSignal.timeout(Math.max(1_000, end - Date.now())),
      });
    } catch (e) {
      if ((e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError") {
        throw new AssistantError("Anthropic took too long to answer — try again, or ask something shorter.");
      }
      throw new AssistantError("Couldn't reach Anthropic — check the connection and try again.");
    }
    if (res.ok) return (await res.json()) as { content: Block[]; stop_reason: string };
    if (attempt === 0 && (res.status === 429 || res.status >= 500) && end - Date.now() > 3_000) {
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    const detail = ((await res.json().catch(() => ({}))) as { error?: { message?: string } }).error?.message ?? "";
    if (!switched && modelGone(res.status, detail)) {
      const next = await pickFallback(key, activeModel);
      if (next) {
        console.error(`[assistant] model ${activeModel} unavailable (${res.status}); switching to ${next}. Set ASSISTANT_MODEL to keep it.`);
        activeModel = next;
        switched = true;
        continue;
      }
    }
    if (res.status === 401) throw new AssistantError("Anthropic didn't accept the saved key — check the key in the app's Vercel settings.");
    if (/credit balance/i.test(detail)) throw new AssistantError("Your Anthropic account is out of credit. Add credit at console.anthropic.com (Billing), then try again.");
    if (res.status === 429) throw new AssistantError("Anthropic says we're over the rate or spending limit. Try again in a minute, or check your Anthropic plan.");
    // Plain words on screen; Anthropic's own technical text goes to the server log only.
    console.error(`[assistant] Anthropic ${res.status}: ${detail}`);
    if (res.status === 400) throw new BadChatError("The assistant couldn't answer that — try asking it a different way, or start a new chat.");
    throw new AssistantError(
      res.status >= 500 ? "Anthropic is having trouble right now — try again in a minute." : "The assistant couldn't answer that — try asking it a different way, or start a new chat.",
    );
  }
}
