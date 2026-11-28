import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests only (tests/unit). Every outside service is mocked — no test talks
// to Google, QuickBooks, Calendly or the phones.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["tests/unit/**/*.test.ts"], environment: "node" },
});
