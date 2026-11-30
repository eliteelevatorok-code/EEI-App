import { archiveElevator } from "@/lib/archive";
import { LayoutError } from "@/lib/layout";
import { FIRST_ROW, NoSuchRow, requireElevatorRow } from "@/lib/sheet";

export const runtime = "nodejs";

// POST { row, okla, confirm: "REMOVE" } → copy the elevator to the Removed tab
// and delete its Elevators row. Two confirmations belong in the UI; the API
// still requires the confirm word so a stray tap can't archive anything.

export async function POST(req: Request) {
  let body: { row?: number; okla?: string; confirm?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const okla = String(body.okla ?? "").trim();
  if (!Number.isInteger(body.row) || (body.row as number) < FIRST_ROW || !okla) {
    return Response.json({ error: "Missing elevator" }, { status: 400 });
  }
  if (body.confirm !== "REMOVE") {
    return Response.json({ error: "Confirm remove first." }, { status: 400 });
  }
  try {
    const row = await requireElevatorRow(body.row as number, okla);
    await archiveElevator(row, okla);
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof NoSuchRow) return Response.json({ error: err.message }, { status: 404 });
    if (err instanceof LayoutError) return Response.json({ error: err.message }, { status: 503 });
    return Response.json({ error: "Couldn't remove it just now — try again in a minute." }, { status: 502 });
  }
}
