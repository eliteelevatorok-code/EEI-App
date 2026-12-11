import { afterWrite } from "@/lib/advance";
import { firstProblem } from "@/lib/fields";
import { LayoutError } from "@/lib/layout";
import { FIRST_ROW, NoSuchRow, cell, ensureFolderHeader, readRow, requireElevatorRow, writeRow, type Col } from "@/lib/sheet";

export const runtime = "nodejs";

// POST { row, okla, values, from? } → update contact, billing, location, notes,
// due date, and the other dashboard fields people used to have to edit on the
// sheet. Same field rules as new-elevator / the assistant (src/lib/fields.ts).
// `from` (optional): refuse with 409 if any of those cells changed since the
// screen loaded.

const ALLOWED: Col[] = [
  "building", "area", "city", "account", "contact", "email", "phone",
  "maintCo", "maintContact", "maintEmail", "maintPhone", "type", "floors",
  "cycle", "price", "moneyPath", "due", "notes", "poNumber", "folder",
];

export async function POST(req: Request) {
  let body: { row?: number; okla?: string; values?: Record<string, unknown>; from?: Record<string, unknown> };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const okla = String(body.okla ?? "").trim();
  if (!Number.isInteger(body.row) || (body.row as number) < FIRST_ROW || !okla) {
    return Response.json({ error: "Missing elevator" }, { status: 400 });
  }
  const values: Partial<Record<Col, string>> = {};
  for (const [k, v] of Object.entries(body.values ?? {})) {
    if (!ALLOWED.includes(k as Col)) return Response.json({ error: `"${k}" isn't editable here` }, { status: 400 });
    values[k as Col] = String(v ?? "").trim().slice(0, k === "notes" ? 2000 : 200);
  }
  if (!Object.keys(values).length) return Response.json({ error: "Nothing to save" }, { status: 400 });
  const problem = firstProblem(values as Record<string, string>);
  if (problem) return Response.json({ error: problem }, { status: 400 });
  try {
    const row = await requireElevatorRow(body.row as number, okla);
    if ("folder" in values) await ensureFolderHeader(); // first folder ever: add the BZ column + header
    if (body.from && typeof body.from === "object") {
      const r = await readRow(row);
      const moved = (Object.keys(values) as Col[]).filter(
        (k) => k in body.from! && cell(r, k) !== String(body.from![k] ?? "").trim(),
      );
      if (moved.length) {
        return Response.json(
          { error: `Changed somewhere else since this screen loaded (${moved.join(", ")}). Nothing was saved — refresh and try again.` },
          { status: 409 },
        );
      }
    }
    await writeRow(row, values);
    await afterWrite(row);
    return Response.json({ ok: true, row });
  } catch (err) {
    if (err instanceof NoSuchRow) return Response.json({ error: err.message }, { status: 404 });
    if (err instanceof LayoutError) return Response.json({ error: err.message }, { status: 503 });
    return Response.json({ error: "Couldn't save just now — try again in a minute." }, { status: 502 });
  }
}
