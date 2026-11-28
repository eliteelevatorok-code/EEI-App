// The dashboard (the Google Sheet the whole system runs on). Not a secret: only
// Google accounts the sheet is shared with can open it.
//
// Which sheet comes from NEXT_PUBLIC_DASHBOARD_SHEET_ID, so a test copy of the
// app can run against the sandbox sheet without touching the real one. When it
// isn't set (the live site today) it's the live dashboard, exactly as before.
export const LIVE_DASHBOARD_ID = "1HlV3pkQc0sdwghuzlcMRgC0WAkR-pSBOLDM8xjVP4Ss";
export const DASHBOARD_ID = process.env.NEXT_PUBLIC_DASHBOARD_SHEET_ID?.trim() || LIVE_DASHBOARD_ID;
export const DASHBOARD_URL = `https://docs.google.com/spreadsheets/d/${DASHBOARD_ID}/edit`;
