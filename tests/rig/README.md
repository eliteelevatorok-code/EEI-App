# Test rig (break-it testing without touching anything real)

`npm run rig` builds a copy of the app and starts it on http://127.0.0.1:3105 with:

- the dashboard id set to the **sandbox** sheet (`NEXT_PUBLIC_DASHBOARD_SHEET_ID`), and
  every Google / QuickBooks / Calendly / Anthropic / push call answered by in-process
  fakes (`fakes.cjs`, loaded by `preload.cjs`). The fakes refuse the live sheet id and
  any host they don't know, and the preload refuses to run on Vercel.
- 22 made-up elevators (OK # 9900xx) covering the awkward cases (no email, no price,
  hand-typed mess, duplicates, red tag, paid-but-never-invoiced, emoji, formulas).
- the login wall opened in the test copy only (same edit the phone-test workflow makes).

What the app *would* have sent (QuickBooks invoice emails, push alerts, Drive uploads)
lands in `$RIG_DIR/outbox.jsonl`. Upstream failures are injected through
`$RIG_DIR/faults.json`, e.g. `{"sheets":{"status":500,"times":2}}` or `{"qb":{"hang":true}}`.

`npm run attack` runs the API and finalize attacks against the running rig.

## Round 2 tools (2026-11-28)

| Script | What it does |
| --- | --- |
| `make-sim.mjs <blueprint.json> [--ticks N] [--hourly] [--json out]` | Runs a saved Make blueprint (read-only copy) against the rig: filters, formulas, emails (captured, never sent), sheet updates, HTTP calls with the rig key. Modelling guesses are marked `ASSUME`. Never point it at a live blueprint's key — it always uses `rig-scheduler-key`. |
| `scenario-lifecycle.mjs` | One elevator start to finish through the simulator: finalize → report emails → invoice → reminders at 31/46/61 days → Paid → reset. |
| `attack-calendly.mjs` | Calendly book / cancel / reschedule / unknown email / double booking / Calendly down (K1–K8). |
| `attack-pages.mjs` | PO, safety-test and pay pages: file types and sizes, double submit, stale links after the yearly reset. |
| `attack-outage.mjs` | Missed-check alert after 2.5h / 4h gaps, Sheets down then back, hand edits to Config. |
