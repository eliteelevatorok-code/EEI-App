# EEI app — operations runbook

What to do when something goes wrong, and the routine safety settings. Plain steps;
each says **where** (which website) and **who** can do it.

Contents: [Bad deploy](#a-bad-deploy-roll-back) · [Backups](#backups-and-restoring-the-dashboard) ·
[Rotate the scheduler key](#rotate-the-scheduler-key) · [Other keys](#other-keys) ·
[Staging](#staging-try-changes-without-the-live-sheet) · [Monitoring](#monitoring-and-alerts) ·
[Spend caps](#spend-caps-and-billing-alerts) · [Checks before merging](#checks-before-merging)

---

## A bad deploy: roll back

Every merge to `main` deploys to https://eeireports.sbs within about two minutes.

1. **Vercel → EEI project → Deployments.** Find the last deployment marked *Production*
   that worked (the one before the bad one).
2. **⋯ → Instant Rollback.** The live site switches back in seconds; nothing is rebuilt.
3. While rolled back, Vercel **stops promoting new merges automatically**. After the fix is
   merged, open the new deployment and choose **Promote to Production** (this turns automatic promotion back on).
4. Fix forward in GitHub: **Revert** the bad PR (the PR page's *Revert* button makes a new PR),
   let the checks pass, merge.

The Make scenarios and the Google Sheet are not affected by a rollback. Only the app's code changes.
If a deploy wrote bad data to the sheet, see *Backups* below.

## Backups and restoring the dashboard

Two layers:

| Layer | What | Where | Good for |
|---|---|---|---|
| Google version history | Every edit, kept by Google | Sheet → **File → Version history** | Undoing a recent mistake in a few cells or a tab, formats included |
| Daily app backup *(PR #24)* | Every tab as typed (formulas kept) once a day, one JSON file per day | Drive → Reports folder → `_Backups` | A wiped or scrambled tab, a deleted sheet, or rolling back further than history is easy to read |

The daily backup runs inside the hourly `/api/push/run` call (first call each day). If it fails,
Robert gets one problem alert that day. Config's `lastBackup` shows the last good day.
**Secrets are never in a backup.** The file lists their names under `withheld`.

**Restore (do it on a copy first):**
1. Download the day's `EEI dashboard backup YYYY-MM-DD.json` from `_Backups`.
2. Make a copy of the dashboard (**File → Make a copy**) or use the sandbox sheet.
3. On a computer with the repo and the service-account key:
   ```bash
   node scripts/restore-backup.mjs "EEI dashboard backup 2026-11-28.json" --sheet <COPY_ID>
   # only some tabs:   --tabs Elevators,Payments
   ```
4. Check the copy. If it's right, run it again with `--sheet <LIVE_ID> --live`, or copy
   rows over by hand. The script refuses the live sheet without `--live`.
5. Re-enter the Config values the script lists (it prints the names, never the values).
6. A tab the script had to **create** has no number formats (dates and $ show as plain numbers).
   Copy formats from a good copy: **Paste special → Format only**.

Tested 2026-11-28: on the rig, every tab came back identical. On the real sandbox sheet, the
Elevators tab (including the Next-action ARRAYFORMULA) came back identical as typed.

## Rotate the scheduler key

`pushRunSecret` (Config tab) is the key the Make scenarios send in the `x-scheduler-key`
header. Anyone holding it can trigger scheduled steps (invoices, the master switch, push runs).
**Rotate it now if it was ever shown or pasted anywhere** (it was shown in an audit tool's
output on 2026-11-28), and once a year otherwise.

Needs PR #26 (overlap key) merged. **Who:** Stephen or Robert (Config tab + Make).
1. Make a new key on any computer: `openssl rand -base64 32 | tr -d '/+='`
2. Config tab: add the row **`pushRunSecretNext`** with the new key. Wait **5 minutes** (the app
   rereads Config every 5 minutes). The app now accepts the old *and* the new key.
3. Make: in **EEI – daily lifecycle** (5 endpoints: invoice/run, payments/log, push/problem,
   report, switches/master) and **EEI – push alerts** (push/run), change every HTTP module's
   `x-scheduler-key` header to the new key. Save each scenario.
4. Run each scenario once (**Run once**) and check it's green.
5. Config: put the new key in **`pushRunSecret`** and clear `pushRunSecretNext`. Wait 5 minutes.
6. Check the next hourly run is green and the app shows no *automation silent* banner.

Side effect: an Ask-tab Confirm card that was open during step 5 won't apply (the cards are
signed with this key). Just ask again.

## Other keys

All in **Vercel → Project → Settings → Environment Variables** (then **Redeploy**):
`GOOGLE_SERVICE_ACCOUNT_JSON` (Google Cloud → IAM → service account → Keys: add a new key, update
Vercel, delete the old one), `GOOGLE_OAUTH_*` (Drive sign-in), `CLERK_SECRET_KEY` (Clerk → API keys),
`ANTHROPIC_API_KEY` (console.anthropic.com → API keys). QuickBooks and push keys live sealed in
the Config tab. QuickBooks: disconnect and reconnect in the app's settings.

## Staging: try changes without the live sheet

Every PR gets a Vercel **preview** deployment. The app always points previews at the
**sandbox** sheet (`SANDBOX_DASHBOARD_ID` in `src/lib/dashboard.ts`), even if
`NEXT_PUBLIC_DASHBOARD_SHEET_ID` is unset or still has the live id. Production and
local are unchanged: they use that env var if set, otherwise the live dashboard.
Previews also refuse to write to the live Drive Reports folder, change the live
Calendly schedule, or use the real QuickBooks company. Keep the sandbox sheet's
Config on QuickBooks *sandbox*. The test rig (`tests/rig/run.sh`) is the full
offline staging: fake Google, QuickBooks, Calendly and phones.

## Monitoring and alerts

| What | How it's watched today | Recommended addition |
|---|---|---|
| Make stops calling (scenario off, key wrong) | Heartbeat + red *automation silent* banner in the app | External uptime check (below) |
| Site down / certificate | none | **UptimeRobot / Better Stack** free: `https://eeireports.sbs/privacy` every 5 min, alert Robert's email/phone |
| Server errors | Vercel → Logs (kept only briefly: about 1 hour on Hobby, 1 day on Pro) | Vercel **Observability** or Sentry for error alerts |
| Speed on phones | none | Vercel **Speed Insights** (no cookies) |
| Daily backup | One problem alert if it fails; Config `lastBackup` | — |

## Spend caps and billing alerts

| Service | Setting | Where |
|---|---|---|
| Vercel | Spend Management cap + email at 50/75/100% | Vercel → Team → Settings → Billing |
| Make | Operations-usage notifications; check the plan's monthly ops vs hourly runs | Make → Organization → Subscription / Notifications |
| Google Cloud (Sheets/Drive API) | Budget + alert at $1 (APIs are free at this volume; this catches surprises) | console.cloud.google.com → Billing → Budgets & alerts |
| Anthropic (Ask tab) | Monthly spend limit + email alert | console.anthropic.com → Settings → Limits |

## Checks before merging

`npm test` (unit), `npx tsc --noEmit`, `npx eslint .`, `npm audit --omit=dev`, the phone tests
(automatic on every PR), and for automation changes the rig: `tests/rig/run.sh` then
`node tests/rig/attack-api.mjs` etc. `docs/ci-proposal.yml` runs the first four
automatically once it's copied into `.github/workflows/`.
Assistant behaviour (prompt injection etc.): `ANTHROPIC_API_KEY=… npm run eval` *(PR #26)*.
