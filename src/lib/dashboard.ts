// The dashboard (the Google Sheet the whole system runs on). Not a secret: only
// Google accounts the sheet is shared with can open it.
//
// Which sheet comes from NEXT_PUBLIC_DASHBOARD_SHEET_ID, so a test copy of the
// app can run against the sandbox sheet without touching the real one. When it
// isn't set (the live site today) it's the live dashboard, exactly as before.
//
// Vercel preview deployments always use the sandbox sheet, even if that env
// var is unset or still points at the live one. Production and local are
// unchanged. These process.env.NAME reads are written out in full so Next.js
// can inline NEXT_PUBLIC_* values into the browser bundle at build time.
export const LIVE_DASHBOARD_ID = "1HlV3pkQc0sdwghuzlcMRgC0WAkR-pSBOLDM8xjVP4Ss";
export const SANDBOX_DASHBOARD_ID = "1Ge2mLOidNaSr97Nm3IScpJVpxTpQBGvm3rGTfEhkwcg";

export function isVercelPreview(): boolean {
  // Server: VERCEL_ENV. Browser: NEXT_PUBLIC_VERCEL_ENV (Vercel sets this by default).
  return process.env.VERCEL_ENV === "preview" || process.env.NEXT_PUBLIC_VERCEL_ENV === "preview";
}

export function dashboardId(): string {
  if (isVercelPreview()) return SANDBOX_DASHBOARD_ID;
  return process.env.NEXT_PUBLIC_DASHBOARD_SHEET_ID?.trim() || LIVE_DASHBOARD_ID;
}

export const DASHBOARD_ID = dashboardId();
export const DASHBOARD_URL = `https://docs.google.com/spreadsheets/d/${DASHBOARD_ID}/edit`;
