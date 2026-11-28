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
