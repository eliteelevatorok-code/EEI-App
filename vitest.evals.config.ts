import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Assistant evals: real calls to Anthropic (costs a few cents a run), so they are
// NOT part of `npm test`. Run with: ANTHROPIC_API_KEY=… npm run eval
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["tests/evals/**/*.eval.ts"], environment: "node", testTimeout: 120_000 },
});
