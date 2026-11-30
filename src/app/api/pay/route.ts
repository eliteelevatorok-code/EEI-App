import { afterWrite } from "@/lib/advance";
import { findForPay, markPaid } from "@/lib/pay";
import { getInvoicePayLink, isSandbox } from "@/lib/quickbooks";
import { PAY_NOTHING_DUE } from "@/lib/oldLinks";

export const runtime = "nodejs";

// GET /api/pay?t=<token> → { building, price, alreadyPaid, nothingDue, real, payUrl } so the
// page can show which building and amount. Reveals nothing without a valid token.
// Real company: payUrl is QuickBooks' own pay-online page for the invoice (empty
// if QuickBooks has none — then the page points to QuickBooks' invoice email).
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("t") ?? "";
  const el = await findForPay(token);
  if (!el) return Response.json({ error: "not-found" }, { status: 404 });
  // No bill out this cycle (an old link after the yearly reset, or before this
  // year's invoice): say so — never show this year's price as owed.
  if (!el.open && !el.alreadyPaid) return Response.json({ building: el.building, nothingDue: true });
  const real = !(await isSandbox());
  const payUrl = real && el.invoiceId && el.open ? await getInvoicePayLink(el.invoiceId).catch(() => "") : "";
  return Response.json({ building: el.building, price: el.open ? el.price : "", alreadyPaid: el.alreadyPaid, real, payUrl });
}

// POST { token } → flips the row's Paid box to "Paid". A deliberate button press,
// not a link the email client can trigger by prefetching.
// TEST ONLY: once QuickBooks is on the real company, payment is detected from the
// QuickBooks balance, so this button is refused — otherwise anyone holding the
// link could mark a bill paid without paying.
export async function POST(req: Request) {
  if (!(await isSandbox())) {
    return Response.json({ error: "Please pay using the link in your QuickBooks invoice." }, { status: 403 });
  }
  let body: { token?: string };
  try {
    body = (await req.json()) as { token?: string };
  } catch {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  const el = await findForPay(String(body.token ?? ""));
  if (!el) return Response.json({ error: "This link isn't recognized." }, { status: 404 });
  if (el.alreadyPaid) return Response.json({ ok: true });
  if (!el.open) return Response.json({ error: PAY_NOTHING_DUE }, { status: 409 });
  try {
    await markPaid(el.row);
    await afterWrite(el.row);
  } catch {
    return Response.json({ error: "Couldn't save just now — please try again in a minute." }, { status: 502 });
  }
  return Response.json({ ok: true });
}
