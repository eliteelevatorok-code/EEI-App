import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe("dashboard sheet id", () => {
  it("stays on the live sheet when nothing is set (no change for production)", async () => {
    vi.stubEnv("NEXT_PUBLIC_DASHBOARD_SHEET_ID", "");
    const d = await import("@/lib/dashboard");
    expect(d.DASHBOARD_ID).toBe(d.LIVE_DASHBOARD_ID);
  });
  it("lets a test copy point at another sheet", async () => {
    vi.stubEnv("NEXT_PUBLIC_DASHBOARD_SHEET_ID", " sandbox-id ");
    const d = await import("@/lib/dashboard");
    expect(d.DASHBOARD_ID).toBe("sandbox-id");
    expect(d.DASHBOARD_URL).toContain("/d/sandbox-id/");
  });
});
