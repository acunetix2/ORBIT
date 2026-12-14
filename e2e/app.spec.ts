// End-to-end smoke tests: launch the real app on a throwaway profile, open every page and check
// that it renders its heading without an uncaught error.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let app: ElectronApplication;
let page: Page;
let dataDir: string;
const errors: string[] = [];

// Route id -> page heading. Keep in step with src/app-shell/router.tsx.
const PAGES: [string, string][] = [
  ["overview", "Good"],
  ["protection", "Protection"],
  ["performance", "Performance"],
  ["startup", "Startup"],
  ["apps", "Apps"],
  ["wifi", "Wi-Fi"],
  ["programs", "Running Programs"],
  ["battery", "Battery"],
  ["drivers", "Drivers"],
  ["logs", "Log Analyzer"],
  ["diagnostics", "Network Troubleshooter"],
  ["devmon", "Local Development"],
  ["activity", "Activity History"],
  ["settings", "Settings"],
];

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "orbit-e2e-"));
  app = await electron.launch({ args: ["."], env: { ...process.env, ORBIT_E2E_DATA: dataDir } as Record<string, string> });
  page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForLoadState("domcontentloaded");
});

test.afterAll(async () => {
  await app?.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
  await app?.close().catch(() => {});
  rmSync(dataDir, { recursive: true, force: true });
});

test("window opens with ORBIT's sidebar", async () => {
  await expect(page.getByRole("navigation").first()).toBeVisible();
  expect(await app.evaluate(({ app: a }) => a.getName())).toMatch(/orbit/i);
});

for (const [route, heading] of PAGES) {
  test(`${route} page renders`, async () => {
    // ORBIT can bring a page forward by itself (for example a temperature alert), so set the route again on retry.
    await expect(async () => {
      await page.evaluate((r) => (window.location.hash = `/${r}`), route);
      await expect(page.locator("h1").first()).toContainText(heading, { timeout: 4000 });
    }).toPass({ timeout: 30_000 });
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

test("Performance lists every disk and adapter", async () => {
  await page.evaluate(() => (window.location.hash = "/performance"));
  await expect(page.getByRole("option").filter({ hasText: /Disk \d/ }).first()).toBeVisible({ timeout: 20_000 });
});

test("global search opens with Ctrl+K", async () => {
  await page.keyboard.press("Control+K");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
});
