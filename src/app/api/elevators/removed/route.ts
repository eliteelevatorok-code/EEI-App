import { listRemoved } from "@/lib/archive";
import { LayoutError } from "@/lib/layout";

export const runtime = "nodejs";

// GET → elevators currently on the Removed tab (newest first).

export async function GET() {
  try {
    const items = await listRemoved();
    return Response.json({ items });
  } catch (err) {
    if (err instanceof LayoutError) return Response.json({ error: err.message }, { status: 503 });
    return Response.json({ error: "Couldn't load removed elevators just now." }, { status: 502 });
  }
}
