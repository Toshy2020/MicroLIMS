import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { captureAll, writeCaptureReport, type CapturePage } from "./capture.ts";
import { loadConfig, localAddress } from "./config.ts";
import { buildDemoData, type Credentials } from "./demo-data.ts";
import { readPlanIds, validateShots, type ShotList, type Target } from "./shots.ts";

const docs = new URL("../../../documents/Screenshots/", import.meta.url);
const report = fileURLToPath(new URL("../out/report.md", import.meta.url));

function named(page: Page, role: string, name?: string): Locator {
  return page.getByRole(role as Parameters<Page["getByRole"]>[0], { name, exact: true });
}

function locator(page: Page, target: Target): Locator {
  return target.role ? named(page, target.role, target.name) : page.getByText(target.text ?? "", { exact: true });
}

type BrowserState = Awaited<ReturnType<import("playwright").BrowserContext["storageState"]>>;

async function openPage(
  browser: Browser, appUrl: URL, apiUrl: URL, states: Map<string, BrowserState>, credentials?: Credentials
): Promise<CapturePage> {
  const storageState = credentials ? states.get(credentials.username) : undefined;
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "light",
    reducedMotion: "reduce",
    timezoneId: "Africa/Cairo",
    locale: "en-GB",
    serviceWorkers: "block",
    storageState
  });
  await context.addInitScript(() => localStorage.setItem("microlims-theme-mode", "light"));
  await context.route("**/*", async (route) => {
    const origin = new URL(route.request().url()).origin;
    if (origin === appUrl.origin || origin === apiUrl.origin) await route.continue();
    else await route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  if (credentials && !storageState) {
    try {
      await page.goto(new URL("/login", appUrl).href, { waitUntil: "domcontentloaded" });
      await page.getByLabel("Username", { exact: true }).fill(credentials.username);
      await page.getByLabel("Password", { exact: true }).fill(credentials.password);
      await named(page, "button", "Sign In").click();
      await page.waitForURL((url) => url.origin === appUrl.origin && url.pathname !== "/login");
      states.set(credentials.username, await context.storageState());
    } catch (error) {
      await context.close();
      throw error;
    }
  }
  return {
    async goto(url) {
      await page.goto(url, { waitUntil: "domcontentloaded" });
    },
    click: (role, name) => named(page, role, name).click(),
    fill: (label, value) => page.getByLabel(label, { exact: true }).fill(value),
    press: (key) => page.keyboard.press(key),
    waitFor: (target) => locator(page, target).waitFor({ state: "visible" }),
    async screenshot(path, fullPage, mask) {
      await page.screenshot({
        path, fullPage, animations: "disabled", caret: "hide",
        mask: mask.map((text) => page.getByText(new RegExp(text)))
      });
    },
    close: () => context.close()
  };
}

async function main() {
  const cfg = loadConfig(process.env);
  const list: ShotList = JSON.parse(await readFile(new URL("shots.json", docs), "utf8"));
  const plan = readPlanIds(await readFile(new URL("SCREENSHOT_PLAN.md", docs), "utf8"));
  const errors = validateShots(list, plan);
  if (errors.length) throw new Error(errors.join("\n"));
  const data = await buildDemoData(cfg);
  if (process.argv.includes("--data-only")) {
    console.log("Demo data setup complete.");
    return;
  }
  const appUrl = localAddress(cfg.appBaseUrl);
  const apiUrl = localAddress(cfg.apiBaseUrl);
  const browser = await chromium.launch();
  const states = new Map<string, BrowserState>();
  try {
    const result = await captureAll(cfg, data, list.shots, (user) => openPage(browser, appUrl, apiUrl, states, user));
    process.exitCode = await writeCaptureReport(report, result, list.notCapturable);
  } finally {
    await browser.close();
  }
}

main().catch(async (error: unknown) => {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(reason);
  process.exitCode = 1;
  await mkdir(new URL("../out/", import.meta.url), { recursive: true });
  await writeFile(report, "# Manual screenshot capture\n\nSetup failed: " + reason + "\n");
});
