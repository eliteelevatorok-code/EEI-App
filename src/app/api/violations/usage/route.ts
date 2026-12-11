import { readUseCounts } from "@/lib/violationUse";

export const runtime = "nodejs";

// How often each violation has been on a filed report, for the report's
// "Most used" pane. Signed-in only (not in the public list in proxy.ts).
export async function GET() {
  try {
    return Response.json({ counts: await readUseCounts() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Couldn't read the violation history right now." }, { status: 502 });
  }
}
