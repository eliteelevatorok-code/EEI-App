import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe("dashboard sheet id", () => {
  it("stays on the live sheet when nothing is set (no change for production)", async () => {
    vi.stubEnv("NEXT_PUBLIC_DASHBOARD_SHEET_ID", "");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "");
    const d = await import("@/lib/dashboard");
    expect(d.DASHBOARD_ID).toBe(d.LIVE_DASHBOARD_ID);
    expect(d.dashboardId()).toBe(d.LIVE_DASHBOARD_ID);
  });
  it("lets a test copy point at another sheet", async () => {
    vi.stubEnv("NEXT_PUBLIC_DASHBOARD_SHEET_ID", " sandbox-id ");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "");
    const d = await import("@/lib/dashboard");
    expect(d.DASHBOARD_ID).toBe("sandbox-id");
    expect(d.DASHBOARD_URL).toContain("/d/sandbox-id/");
  });
  it("uses the sandbox sheet on a Vercel preview, even if the env var is unset", async () => {
    vi.stubEnv("NEXT_PUBLIC_DASHBOARD_SHEET_ID", "");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "");
    const d = await import("@/lib/dashboard");
    expect(d.DASHBOARD_ID).toBe(d.SANDBOX_DASHBOARD_ID);
    expect(d.DASHBOARD_URL).toContain(`/d/${d.SANDBOX_DASHBOARD_ID}/`);
  });
  it("uses the sandbox sheet on a Vercel preview even if the env var still has the live id", async () => {
    vi.stubEnv("NEXT_PUBLIC_DASHBOARD_SHEET_ID", "1HlV3pkQc0sdwghuzlcMRgC0WAkR-pSBOLDM8xjVP4Ss");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "preview");
    const d = await import("@/lib/dashboard");
    expect(d.dashboardId()).toBe(d.SANDBOX_DASHBOARD_ID);
    expect(d.DASHBOARD_ID).toBe(d.SANDBOX_DASHBOARD_ID);
  });
  it("does not treat a local or production deploy as a preview", async () => {
    const { isVercelPreview, dashboardId, LIVE_DASHBOARD_ID } = await import("@/lib/dashboard");
    vi.stubEnv("NEXT_PUBLIC_DASHBOARD_SHEET_ID", "");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");
    expect(isVercelPreview()).toBe(false);
    expect(dashboardId()).toBe(LIVE_DASHBOARD_ID);
    vi.stubEnv("VERCEL_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "");
    expect(isVercelPreview()).toBe(false);
    expect(dashboardId()).toBe(LIVE_DASHBOARD_ID);
  });
});
