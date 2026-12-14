import { defineConfig } from "@playwright/test";

// End-to-end tests drive the built Electron app (run `npm run build` first, or use `npm run e2e`).
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [["list"]],
});
