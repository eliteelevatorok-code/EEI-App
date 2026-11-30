import { clerkClient, clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { isAllowed } from "@/lib/allowlist";
import { SlidingLimit, clientIp } from "@/lib/rateLimit";

// No Origin header (same-origin GETs, some older browsers, server tools) is let
// through to the login check; a DIFFERENT site's origin is not.
export function sameOrigin(origin: string | null, host: string): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

// Login wall for the whole app (Next 16 calls this file proxy.ts; it used to be
// middleware.ts). Public routes never require sign-in: the customer/maintenance
// pages (PO, maint, pay, report) are opened from emails and authorized by the
// random link token in the address; the scheduler endpoints (push/run,
// push/problem, invoice/run, switches/master, payments/log, lifecycle/tick) are authorized by the secret in
// schedulerKey.ts. /privacy is public for Google (and Intuit), /terms for Intuit; /api/push/ack only writes a
// log line when an alert reaches a phone (the app may be closed then); /api/pagelog only logs a line for a real
// link code (customer page tracker, src/lib/pageLog.ts).
// Exact paths only. A pattern like "/api/pay(.*)" also matches "/api/payments"
// — which once left the payments list readable without signing in (2026-10-28).
// (The ?t=… link code is a query string, not part of the path.)
const isPublic = createRouteMatcher([
  "/sign-in(.*)", // Clerk's sign-in pages live under this one
  "/not-authorized",
  "/privacy",
  "/terms",
  "/robots.txt", // tells search engines to stay out — they must be able to read it
  "/po",
  "/api/po",
  "/maint",
  "/api/maint",
  "/api/report",
  "/pay",
  "/api/pay",
  "/api/push/run",
  "/api/push/problem",
  "/api/push/ack",
  "/api/invoice/run",
  "/api/switches/master",
  "/api/payments/log",
  "/api/lifecycle/tick",
  "/api/pagelog",
]);

// The no-login pages opened from customer emails (each request reads the sheet).
const isLinkPage = createRouteMatcher(["/po", "/api/po", "/maint", "/api/maint", "/api/report", "/pay", "/api/pay", "/api/pagelog", "/api/push/ack"]);
const linkLimit = new SlidingLimit(30, 60_000);

export default clerkMiddleware(async (auth, req) => {
  if (isLinkPage(req) && !linkLimit.take(clientIp(req.headers))) {
    return new NextResponse("Too many requests — please wait a minute and try again.", { status: 429, headers: { "Retry-After": "60" } });
  }
  if (isPublic(req)) return;
  // Changes inside the app come from the app's own pages. A request from another
  // site (a forged form or script riding on Robert's login) is refused — the
  // login cookie's SameSite setting already blocks most; this closes the rest.
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !sameOrigin(req.headers.get("origin"), req.nextUrl.host)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const { userId, sessionClaims } = await auth.protect();

  // Enforce the four-email allowlist. Read the email from the session token
  // first (fast); if it isn't there, fetch it from Clerk. Fail CLOSED — if we
  // can't confirm an approved email, turn the person away.
  let email = (sessionClaims as { email?: string } | null)?.email;
  if (!email && userId) {
    try {
      const client = await clerkClient();
      const user = await client.users.getUser(userId);
      email = user.primaryEmailAddress?.emailAddress ?? user.emailAddresses[0]?.emailAddress;
    } catch {
      email = undefined;
    }
  }
  if (!isAllowed(email)) {
    return NextResponse.redirect(new URL("/not-authorized", req.url));
  }
});

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
