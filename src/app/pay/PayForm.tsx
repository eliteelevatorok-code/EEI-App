"use client";

import { useEffect, useState } from "react";
import { Button, PublicPage } from "@/components/ui";
import { logEvent, startPageLog } from "@/lib/pageLog";
import { call } from "@/lib/net";
import { PAY_NOTHING_DUE } from "@/lib/oldLinks";

type Info = { building: string; price?: string; alreadyPaid?: boolean; nothingDue?: boolean; real?: boolean; payUrl?: string };

// The "Pay your invoice" screen (linked from the invoice and reminder emails).
// Real company: one button to QuickBooks' own pay-online page; QuickBooks'
// balance then marks it paid on the dashboard. Test company: a "Pay now" button
// that marks it paid directly (the server refuses that button on the real company).
export default function PayForm({ token }: { token: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [submitErr, setSubmitErr] = useState("");

  useEffect(() => {
    if (!token) return;
    startPageLog("pay", token);
    call(`/api/pay?t=${encodeURIComponent(token)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error();
        return (await r.json()) as Info;
      })
      .then((d) => {
        setInfo(d);
        if (d.alreadyPaid) setDone(true);
        logEvent("page shown", d.nothingDue ? "nothing due" : d.alreadyPaid ? "already paid" : d.real ? (d.payUrl ? "Pay online button" : "no pay link (QuickBooks email only)") : "test Pay now button");
      })
      .catch((e) => {
        logEvent("page didn't load", e instanceof Error ? e.message : String(e));
        setLoadErr("We couldn't find this link. Please use the link from your invoice email.");
      });
  }, [token]);

  async function pay() {
    logEvent("Pay now tapped");
    setBusy(true);
    setSubmitErr("");
    try {
      const r = await call("/api/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      logEvent("server answered", `${r.status}${data.error ? ": " + data.error : ""}`);
      if (!r.ok) throw new Error(data.error || "Something went wrong. Please try again.");
      setDone(true);
    } catch (err) {
      setSubmitErr(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return <PublicPage title="Link incomplete">This link is missing its code. Please use the link from your invoice email.</PublicPage>;
  }
  if (loadErr) return <PublicPage title="Link not found">{loadErr}</PublicPage>;
  if (!info) return <PublicPage><p className="text-center text-sm text-ink-3">Loading…</p></PublicPage>;

  if (info.nothingDue) return <PublicPage title="Nothing to pay">{PAY_NOTHING_DUE}</PublicPage>;

  if (done) {
    return (
      <PublicPage title="Payment recorded — thank you.">
        <p className="text-[15px] text-ink-2">{info.building} is marked paid. Nothing else is needed from you.</p>
      </PublicPage>
    );
  }

  return (
    <PublicPage title="Pay your invoice" subtitle={<>For {info.building}</>}>
      {info.price ? (
        <div className="flex items-baseline justify-between rounded-control bg-accent-soft px-4 py-4">
          <span className="text-sm font-medium text-accent-ink">Amount due</span>
          <span className="text-3xl font-bold tracking-tight text-accent-ink">{info.price}</span>
        </div>
      ) : null}
      {info.real ? (
        info.payUrl ? (
          <a href={info.payUrl} className="btn btn-primary mt-5 w-full" onClick={() => logEvent("Pay online tapped")}>
            Pay online
          </a>
        ) : (
          <p className="mt-5 text-[15px] text-ink-2">
            Please pay with the Pay button in the invoice email from QuickBooks, or reply to it to pay by check.
          </p>
        )
      ) : (
        <>
          {submitErr ? <p className="mt-3 text-sm font-semibold text-danger">{submitErr}</p> : null}
          <Button type="button" full className="mt-5" disabled={busy} onClick={pay}>
            {busy ? "Recording…" : "Pay now"}
          </Button>
        </>
      )}
    </PublicPage>
  );
}
