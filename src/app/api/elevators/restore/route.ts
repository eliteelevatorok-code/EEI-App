import { afterWrite } from "@/lib/advance";
import { restoreElevator } from "@/lib/archive";
import { LayoutError } from "@/lib/layout";

export const runtime = "nodejs";

// POST { okla } → put an archived elevator back on the Elevators tab.

export async function POST(req: Request) {
  let body: { okla?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const okla = String(body.okla ?? "").trim();
  if (!okla) return Response.json({ error: "Missing elevator" }, { status: 400 });
  try {
    const row = await restoreElevator(okla);
    await afterWrite(row);
    return Response.json({ ok: true, row, okla });
  } catch (err) {
    const status = err && typeof err === "object" && "status" in err ? Number((err as { status: number }).status) : 0;
    if (status === 404 || status === 409) {
      return Response.json({ error: err instanceof Error ? err.message : "Couldn't restore" }, { status });
    }
    if (err instanceof LayoutError) return Response.json({ error: err.message }, { status: 503 });
    return Response.json({ error: "Couldn't restore it just now — try again in a minute." }, { status: 502 });
  }
}
