import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import {
  AXE_WCAG_TAGS,
  aggregateAxeResults,
  formatAxeSummaryCsv,
  topAxeViolations
} from "./axeSummary.mjs";
import { assertOutDirOutsideWorktrees, readEnvState, resolveEnvOutDir } from "./env.mjs";
import { assertOutDirOutsideRepo, defaultOutDir, resolveWorktreeRoot } from "./guards.mjs";
import { expandMatrixWithMeta, parseMatrixArgs } from "./matrix.mjs";
import { pdfPageFilenameForShot } from "./naming.mjs";
import { inspectPdfBuffer } from "./pdfMeta.mjs";
import { isPngUniform } from "./pngDiff.mjs";

const FIXED_PRINT_CLOCK_ISO = "2026-06-01T12:00:00.000Z";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(HERE, "..", "..");
const REPO_ROOT = resolveWorktreeRoot(FRONTEND_DIR);
const DEFAULT_MANIFEST_PATH = path.join(HERE, "routes.json");
const AXE_SOURCE_PATH = path.join(FRONTEND_DIR, "node_modules", "axe-core", "axe.min.js");

/**
 * Resolves the browser executable path in priority order:
 * 1. --browser CLI flag
 * 2. MICROLIMS_SHOTS_BROWSER env var
 * 3. Brave -> Edge -> Chrome
 * @param {string | null | undefined} explicitPath
 * @returns {string}
 */
export function resolveBrowserExecutable(explicitPath) {
  if (explicitPath) {
    if (!fs.existsSync(explicitPath)) {
      throw new Error(`Browser executable not found at --browser path: "${explicitPath}".`);
    }
    return explicitPath;
  }

  const envPath = process.env.MICROLIMS_SHOTS_BROWSER;
  if (envPath) {
    if (!fs.existsSync(envPath)) {
      throw new Error(`Browser executable not found at MICROLIMS_SHOTS_BROWSER: "${envPath}".`);
    }
    return envPath;
  }

  const localAppData = process.env.LOCALAPPDATA || "";
  const candidates = process.platform === "win32"
    ? [
        path.join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
      ]
    : [
        "/usr/bin/brave-browser",
        "/usr/bin/microsoft-edge",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium"
      ];

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    "No Chromium-based browser found (checked Brave, Edge, Chrome). Pass --browser <path> or set MICROLIMS_SHOTS_BROWSER."
  );
}

function decodeJwtClaims(token) {
  try {
    const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(Buffer.from(base64, "base64").toString("utf8"));
    const role =
      payload["http://schemas.microsoft.com/ws/2008/06/identity/claims/role"] ??
      payload.role ??
      null;
    const rawPerm = payload.permission;
    const permissions = Array.isArray(rawPerm) ? rawPerm : rawPerm ? [rawPerm] : [];
    return { role, permissions };
  } catch {
    return { role: null, permissions: [] };
  }
}

async function fetchLoginBundle(apiUrl, username, password) {
  const loginRes = await fetch(`${apiUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ username, password })
  });
  const loginJson = await loginRes.json();
  if (!loginRes.ok || loginJson?.success === false) {
    throw new Error(`Login failed for ${username}: ${loginJson?.message || loginRes.status}`);
  }
  const loginData = loginJson.data;

  const meRes = await fetch(`${apiUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${loginData.token}`, Accept: "application/json" }
  });
  const meJson = await meRes.json();
  if (!meRes.ok || meJson?.success === false) {
    throw new Error(`/api/auth/me failed for ${username}: ${meJson?.message || meRes.status}`);
  }
  const me = meJson.data;
  const claims = decodeJwtClaims(loginData.token);

  return {
    token: loginData.token,
    refreshToken: loginData.refreshToken ?? "",
    username: me.username,
    role: claims.role ?? me.role,
    roleName: loginData.roleName ?? me.roleName ?? null,
    permissions: claims.permissions,
    fullName: me.fullName,
    jobTitle: me.jobTitle ?? null,
    userId: me.userId,
    mustChangePassword: Boolean(loginData.mustChangePassword ?? me.mustChangePassword),
    signingPasswordRequired: Boolean(loginData.signingPasswordRequired),
    signInMethod: me.signInMethod ?? "Local"
  };
}

async function setUserUiLanguage(apiUrl, token, lang) {
  const res = await fetch(`${apiUrl}/api/me/ui-state/language`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify({ value: lang })
  });
  if (!res.ok) {
    throw new Error(`Failed to set UI language "${lang}" (${res.status}).`);
  }
}

async function runSetupActions(page, actions) {
  for (const action of actions ?? []) {
    if (!action || typeof action !== "object") continue;
    if (action.type === "click" && action.selector) {
      await page.locator(action.selector).first().click({ timeout: 5000 });
    } else if (action.type === "press" && action.key) {
      await page.keyboard.press(action.key);
    } else if (action.type === "waitForSelector" && action.selector) {
      await page.waitForSelector(action.selector, { timeout: 5000 });
    } else if (action.type === "fill" && action.selector) {
      await page.locator(action.selector).first().fill(String(action.value ?? ""), { timeout: 5000 });
    }
    await page.waitForTimeout(250);
  }
}

async function settlePage(page, lang) {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => null);
  if (lang === "ar") {
    await page
      .waitForFunction(() => globalThis.document.documentElement.dir === "rtl", { timeout: 5_000 })
      .catch(() => null);
  }
  await page
    .waitForFunction(
      () => globalThis.document.querySelectorAll('[role="progressbar"]').length === 0,
      { timeout: 5_000 }
    )
    .catch(() => null);
  await page.evaluate(() => globalThis.document.fonts?.ready).catch(() => null);
}

function loadAllAxeResultsFromDir(axeDir) {
  if (!fs.existsSync(axeDir)) return [];
  const files = fs
    .readdirSync(axeDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".json"))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));

  const results = [];
  for (const file of files) {
    const parsed = JSON.parse(fs.readFileSync(path.join(axeDir, file), "utf8"));
    results.push({
      page: parsed.shot || `${file.slice(0, -5)}.png`,
      violations: Array.isArray(parsed.violations) ? parsed.violations : []
    });
  }
  return results;
}

function mergeShotRecords(existingShots, newShots) {
  const byFilename = new Map();
  for (const item of existingShots ?? []) {
    if (item?.filename) byFilename.set(item.filename, item);
  }
  for (const item of newShots ?? []) {
    if (item?.filename) byFilename.set(item.filename, item);
  }
  return [...byFilename.values()].sort((a, b) => a.filename.localeCompare(b.filename));
}

/**
 * Runs the screenshot + axe-core capture matrix against the running app.
 */
export async function runCapture(options = {}) {
  const startedAt = Date.now();
  const manifestPath = options.manifestPath || DEFAULT_MANIFEST_PATH;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const routes = manifest.routes ?? [];

  const outDir = options.outDir
    ? assertOutDirOutsideRepo(options.outDir, REPO_ROOT)
    : (() => {
        try {
          return resolveEnvOutDir(null);
        } catch {
          return assertOutDirOutsideRepo(
            defaultOutDir(new Date().toISOString().replace(/[:.]/g, "-")),
            REPO_ROOT
          );
        }
      })();

  fs.mkdirSync(outDir, { recursive: true });
  const axeDir = path.join(outDir, "axe");
  fs.mkdirSync(axeDir, { recursive: true });

  let envDir = options.envDir ? assertOutDirOutsideRepo(options.envDir, REPO_ROOT) : outDir;
  let envState;
  if (options.envDir) {
    envState = readEnvState(envDir);
  } else {
    try {
      envState = readEnvState(outDir);
      envDir = outDir;
    } catch {
      try {
        envDir = resolveEnvOutDir(null);
        envState = readEnvState(envDir);
      } catch {
        envState = null;
      }
    }
  }

  if (envState?.frontendRepoRoot) {
    assertOutDirOutsideWorktrees(outDir, [REPO_ROOT, envState.frontendRepoRoot]);
  }

  const viteUrl = (options.url || envState?.viteUrl || "").replace(/\/+$/, "");
  const apiUrl = (options.apiUrl || envState?.apiUrl || "").replace(/\/+$/, "");
  if (!viteUrl) {
    throw new Error("Vite URL is required (run shots:env first or pass --url <viteUrl>).");
  }

  const creds = envState?.credentialsPath && fs.existsSync(envState.credentialsPath)
    ? JSON.parse(fs.readFileSync(envState.credentialsPath, "utf8"))
    : { users: {} };

  const resolveInputFile = (filename) => {
    const inOut = path.join(outDir, filename);
    if (fs.existsSync(inOut)) return inOut;
    const inEnv = path.join(envDir, filename);
    if (fs.existsSync(inEnv)) return inEnv;
    return null;
  };

  let seedSummary = null;
  const seedSummaryPath = resolveInputFile("seed-summary.json");
  if (seedSummaryPath) {
    seedSummary = JSON.parse(fs.readFileSync(seedSummaryPath, "utf8"));
  }

  let seedIds = null;
  const seedIdsPath = resolveInputFile("seed-ids.json");
  if (seedIdsPath) {
    seedIds = JSON.parse(fs.readFileSync(seedIdsPath, "utf8"));
  }

  const matrixResult = expandMatrixWithMeta(routes, {
    preset: options.preset || "smoke",
    roles: options.roles,
    routes: options.routes,
    themes: options.themes,
    widths: options.widths,
    zoom: options.zoom,
    lang: options.lang,
    bench: options.bench,
    states: options.states,
    media: options.media,
    seedIds
  });
  const shots = matrixResult.shots;
  const mediaMode = matrixResult.media;

  if (shots.length === 0) {
    throw new Error("Matrix expansion produced 0 shots. Check --preset / --roles / --routes / seed-ids.json.");
  }

  if (mediaMode === "print") {
    fs.mkdirSync(path.join(outDir, "pdf-pages"), { recursive: true });
  }

  const axeSource = fs.readFileSync(AXE_SOURCE_PATH, "utf8");
  const browserPath = resolveBrowserExecutable(options.browser);
  const browser = await chromium.launch({
    executablePath: browserPath,
    headless: true,
    args: ["--no-first-run", "--disable-extensions", "--disable-background-networking"]
  });

  const activeTempDirs = new Set();
  const cleanupActiveTempDirs = () => {
    for (const dir of activeTempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore temp dir cleanup errors during signal/exit teardown.
      }
      activeTempDirs.delete(dir);
    }
  };

  let browserClosed = false;
  const closeBrowserOnce = async () => {
    if (browserClosed) return;
    browserClosed = true;
    await browser.close().catch(() => {});
  };

  let signalHandled = false;
  const onSignal = (signal) => {
    if (signalHandled) return;
    signalHandled = true;
    cleanupActiveTempDirs();
    void closeBrowserOnce().finally(() => {
      cleanupActiveTempDirs();
      process.exit(signal === "SIGINT" ? 130 : 143);
    });
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  const loginCache = new Map();
  const activeUserLang = new Map();
  const shotRecords = [];

  const rasterisePdfPages = async (sourcePage, fullPdfBuffer, shotFilename, pdfMeta) => {
    const renderedPages = [];
    const pageViewport = pdfMeta.orientation === "landscape"
      ? { width: 1123, height: 794 }
      : { width: 794, height: 1123 };

    const viewerContext = await browser.newContext({
      viewport: pageViewport,
      deviceScaleFactor: 1,
      locale: "en-GB",
      timezoneId: "UTC",
      colorScheme: "light"
    });

    let tempDir = null;
    try {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "microlims-pdf-pages-"));
      activeTempDirs.add(tempDir);

      for (let pageNum = 1; pageNum <= pdfMeta.pageCount; pageNum++) {
        const singlePagePath = path.join(tempDir, `page-${pageNum}.pdf`);
        if (pdfMeta.pageCount > 1) {
          const singlePdfBuf = await sourcePage.pdf({
            format: "A4",
            printBackground: true,
            pageRanges: String(pageNum)
          });
          fs.writeFileSync(singlePagePath, singlePdfBuf);
        } else {
          fs.writeFileSync(singlePagePath, fullPdfBuffer);
        }

        const relPagePng = pdfPageFilenameForShot(shotFilename, pageNum);
        const absPagePng = path.join(outDir, relPagePng);

        const viewerPage = await viewerContext.newPage();
        try {
          const fileUrl = `${pathToFileURL(singlePagePath).href}#toolbar=0&navpanes=0&scrollbar=0&view=Fit`;
          await viewerPage.goto(fileUrl, { waitUntil: "networkidle", timeout: 20_000 });
          const embedDeadline = Date.now() + 5_000;
          while (Date.now() < embedDeadline) {
            const hasEmbedOrFrame =
              viewerPage.frames().length > 1 ||
              (await viewerPage
                .evaluate(() => Boolean(globalThis.document.querySelector("embed")))
                .catch(() => false));
            if (hasEmbedOrFrame) break;
            await viewerPage.waitForTimeout(50);
          }
          await viewerPage.evaluate(
            () =>
              new Promise((resolve) =>
                globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))
              )
          );

          let shotBuffer = null;
          const renderDeadline = Date.now() + 10_000;
          while (Date.now() < renderDeadline) {
            const candidate = await viewerPage.screenshot();
            if (!isPngUniform(candidate)) {
              shotBuffer = candidate;
              break;
            }
            await viewerPage.waitForTimeout(100);
          }
          if (!shotBuffer || isPngUniform(shotBuffer)) {
            throw new Error(`Rasterised PDF page ${pageNum} for "${shotFilename}" rendered uniform/blank.`);
          }

          renderedPages.push({ relPath: relPagePng, absPath: absPagePng, buffer: shotBuffer });
        } finally {
          await viewerPage.close();
        }
      }
    } finally {
      await viewerContext.close().catch(() => {});
      if (tempDir) {
        try {
          fs.rmSync(tempDir, { recursive: true, force: true });
        } catch {
          // Ignore temp dir cleanup errors.
        }
        activeTempDirs.delete(tempDir);
      }
    }
    return renderedPages;
  };

  try {
    for (const shot of shots) {
      let authBundle = null;
      if (shot.role !== "anon") {
        const userKey =
          shot.role === "analyst" && shot.lang === "ar" && creds.users?.analyst_ar
            ? "analyst_ar"
            : shot.role;

        const userCred = creds.users?.[userKey];
        if (!userCred) {
          throw new Error(`No credentials found for role "${shot.role}" (key "${userKey}"). Run shots:seed first.`);
        }
        if (!apiUrl) {
          throw new Error("API URL is required for authenticated roles.");
        }

        if (!loginCache.has(userKey)) {
          const bundle = await fetchLoginBundle(apiUrl, userCred.username, userCred.password);
          loginCache.set(userKey, bundle);
          activeUserLang.set(userKey, null);
        }
        authBundle = loginCache.get(userKey);

        if (activeUserLang.get(userKey) !== shot.lang) {
          await setUserUiLanguage(apiUrl, authBundle.token, shot.lang);
          activeUserLang.set(userKey, shot.lang);
        }
      }

      const context = await browser.newContext({
        viewport: { width: shot.viewport.width, height: shot.viewport.height },
        deviceScaleFactor: shot.viewport.deviceScaleFactor,
        locale: shot.lang === "ar" ? "ar" : mediaMode === "print" ? "en-GB" : "en-US",
        ...(mediaMode === "print" ? { timezoneId: "UTC" } : {}),
        colorScheme: shot.theme
      });

      const consoleErrors = [];
      const pageErrors = [];
      const failedRequests = [];

      try {
        await context.addInitScript(
          ({ theme, bench, auth }) => {
            localStorage.setItem("microlims-theme-mode", theme);
            localStorage.setItem("microlims_bench_mode", bench ? "on" : "off");
            sessionStorage.setItem("microlims_mywork_empty_redirected", "1");

            if (auth) {
              localStorage.setItem("microlims_token", auth.token);
              localStorage.setItem("microlims_refresh_token", auth.refreshToken);
              localStorage.setItem("microlims_username", auth.username);
              localStorage.setItem("microlims_role", auth.role);
              if (auth.roleName) localStorage.setItem("microlims_role_name", auth.roleName);
              else localStorage.removeItem("microlims_role_name");
              localStorage.setItem("microlims_permissions", JSON.stringify(auth.permissions));
              localStorage.setItem("microlims_full_name", auth.fullName);
              if (auth.jobTitle) localStorage.setItem("microlims_job_title", auth.jobTitle);
              else localStorage.removeItem("microlims_job_title");
              localStorage.setItem("microlims_user_id", String(auth.userId));
              localStorage.setItem("microlims_must_change_password", String(auth.mustChangePassword));
              localStorage.setItem("microlims_signing_password_required", String(auth.signingPasswordRequired));
              localStorage.setItem("microlims_sign_in_method", auth.signInMethod);
            }
          },
          { theme: shot.theme, bench: shot.bench, auth: authBundle }
        );

        const page = await context.newPage();

        if (mediaMode === "print") {
          await page.clock.setFixedTime(new Date(FIXED_PRINT_CLOCK_ISO));
        }

        page.on("console", (msg) => {
          if (msg.type() === "error") {
            consoleErrors.push(msg.text());
          }
        });
        page.on("pageerror", (err) => {
          pageErrors.push(err instanceof Error ? err.message : String(err));
        });
        page.on("requestfailed", (req) => {
          failedRequests.push({
            url: req.url(),
            method: req.method(),
            failure: req.failure()?.errorText || "requestfailed"
          });
        });
        page.on("response", (res) => {
          if (res.status() >= 400 && !res.url().endsWith("/favicon.ico")) {
            failedRequests.push({
              url: res.url(),
              method: res.request().method(),
              status: res.status()
            });
          }
        });

        const targetUrl = `${viteUrl}${shot.path}`;
        await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });

        let hasH1 = false;
        if (shot.print) {
          const printRoot = await page
            .waitForSelector(".coa-page, .report-wrapper", { state: "visible", timeout: 15_000 })
            .catch(() => null);
          if (!printRoot) {
            throw new Error(
              `Print shot "${shot.filename}" (${shot.path}) did not render ".coa-page, .report-wrapper".`
            );
          }
        } else {
          const h1Handle = await page
            .waitForSelector("h1", { state: "visible", timeout: 8_000 })
            .catch(() => null);
          hasH1 = Boolean(h1Handle);
        }

        await settlePage(page, shot.lang);

        if (shot.actions.length > 0) {
          await runSetupActions(page, shot.actions);
          await settlePage(page, shot.lang);
        }

        await page.waitForTimeout(200);
        if (shot.print) {
          hasH1 = (await page.locator("h1").count()) > 0;
          if (pageErrors.length > 0 || failedRequests.length > 0) {
            throw new Error(
              `Print shot "${shot.filename}" (${shot.path}) recorded errors (pageErrors=${JSON.stringify(pageErrors)}, failedRequests=${JSON.stringify(failedRequests)}).`
            );
          }
        }

        const shotPath = path.join(outDir, shot.filename);
        const screenPngBuffer = await page.screenshot({ fullPage: true });

        await page.addScriptTag({ content: axeSource });
        const axeRaw = await page.evaluate(async (tags) => {
          return await globalThis.window.axe.run(globalThis.document, {
            runOnly: { type: "tag", values: tags }
          });
        }, AXE_WCAG_TAGS);

        const axeReport = {
          shot: shot.filename,
          url: page.url(),
          tags: AXE_WCAG_TAGS,
          timestamp: axeRaw.timestamp,
          violations: axeRaw.violations,
          incompleteCount: axeRaw.incomplete?.length ?? 0,
          passesCount: axeRaw.passes?.length ?? 0,
          inapplicableCount: axeRaw.inapplicable?.length ?? 0
        };

        let pdfPageCount = null;
        let pdfOrientation = null;
        let pdfPages = [];
        let pdfBuffer = null;
        let rasterisedPages = [];
        if (mediaMode === "print" && shot.pdfPath) {
          await page.emulateMedia({ media: "print" });
          await page.evaluate(() => globalThis.document.fonts?.ready).catch(() => null);
          await page.waitForTimeout(100);

          pdfBuffer = await page.pdf({
            format: "A4",
            printBackground: true
          });

          const pdfMeta = inspectPdfBuffer(pdfBuffer);
          pdfPageCount = pdfMeta.pageCount;
          pdfOrientation = pdfMeta.orientation;
          rasterisedPages = await rasterisePdfPages(page, pdfBuffer, shot.filename, pdfMeta);
          pdfPages = rasterisedPages.map((pg) => pg.relPath);
        }

        if (shot.print && (pageErrors.length > 0 || failedRequests.length > 0)) {
          throw new Error(
            `Print shot "${shot.filename}" (${shot.path}) recorded errors (pageErrors=${JSON.stringify(pageErrors)}, failedRequests=${JSON.stringify(failedRequests)}).`
          );
        }

        fs.writeFileSync(shotPath, screenPngBuffer);
        fs.writeFileSync(
          path.join(outDir, shot.axePath),
          JSON.stringify(axeReport, null, 2) + "\n",
          "utf8"
        );
        if (pdfBuffer && shot.pdfPath) {
          fs.writeFileSync(path.join(outDir, shot.pdfPath), pdfBuffer);
          for (const pg of rasterisedPages) {
            fs.mkdirSync(path.dirname(pg.absPath), { recursive: true });
            fs.writeFileSync(pg.absPath, pg.buffer);
          }
        }

        const h1Text = hasH1
          ? await page.locator("h1").first().innerText().catch(() => "")
          : "";
        const docDir = await page.evaluate(() => globalThis.document.documentElement.dir || "ltr");

        shotRecords.push({
          filename: shot.filename,
          axePath: shot.axePath,
          media: mediaMode,
          pdfPath: shot.pdfPath,
          pdfPageCount,
          pdfOrientation,
          pdfPages,
          role: shot.role,
          path: shot.path,
          finalUrl: page.url(),
          state: shot.state,
          theme: shot.theme,
          width: shot.width,
          zoom: shot.zoom,
          lang: shot.lang,
          dir: docDir,
          bench: shot.bench,
          hasH1,
          h1Text: h1Text.trim(),
          axeViolationCount: axeRaw.violations.reduce(
            (acc, v) => acc + (Array.isArray(v.nodes) && v.nodes.length > 0 ? v.nodes.length : 1),
            0
          ),
          consoleErrors,
          pageErrors,
          failedRequests
        });
      } finally {
        await context.close();
      }
    }
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    cleanupActiveTempDirs();
    await closeBrowserOnce();
  }

  const allAxeResults = loadAllAxeResultsFromDir(axeDir);
  const axeSummaryRows = aggregateAxeResults(allAxeResults);
  const axeCsv = formatAxeSummaryCsv(axeSummaryRows);
  fs.writeFileSync(path.join(outDir, "axe-summary.csv"), axeCsv, "utf8");

  const runSummaryPath = path.join(outDir, "run-summary.json");
  const existingSummary = fs.existsSync(runSummaryPath)
    ? JSON.parse(fs.readFileSync(runSummaryPath, "utf8"))
    : null;
  const mergedShots = mergeShotRecords(existingSummary?.shots, shotRecords);

  const runSummary = {
    preset: options.preset || "smoke",
    media: mediaMode,
    fixedPrintClock: mediaMode === "print" ? FIXED_PRINT_CLOCK_ISO : null,
    fixedTimezone: mediaMode === "print" ? "UTC" : null,
    fixedLocale: mediaMode === "print" ? "en-GB" : null,
    maskedRegions: [],
    outDir,
    viteUrl,
    apiUrl: apiUrl || null,
    dbName: envState?.dbName || null,
    browserPath,
    zoomMethod: "200% zoom emulated via 1280x900 CSS window at deviceScaleFactor=2 (640x450 CSS viewport)",
    axeTags: AXE_WCAG_TAGS,
    shotCount: mergedShots.length,
    durationMs: Date.now() - startedAt,
    consoleErrorCount: mergedShots.reduce((acc, s) => acc + (s.consoleErrors?.length ?? 0) + (s.pageErrors?.length ?? 0), 0),
    failedRequestCount: mergedShots.reduce((acc, s) => acc + (s.failedRequests?.length ?? 0), 0),
    axeTotalViolations: axeSummaryRows.reduce((acc, r) => acc + r.count, 0),
    axeTop10: topAxeViolations(axeSummaryRows, 10),
    notSeeded: seedSummary?.notSeeded ?? existingSummary?.notSeeded ?? [],
    skippedPrintViews: matrixResult.skippedRoutes,
    shots: mergedShots
  };

  fs.writeFileSync(
    runSummaryPath,
    JSON.stringify(runSummary, null, 2) + "\n",
    "utf8"
  );

  return runSummary;
}

async function main() {
  const args = parseMatrixArgs(process.argv.slice(2));
  const summary = await runCapture({
    preset: args.preset,
    roles: args.roles,
    routes: args.routes,
    themes: args.themes,
    widths: args.widths,
    zoom: args.zoom,
    lang: args.lang,
    bench: args.bench,
    states: args.states,
    media: args.media,
    outDir: args.out,
    envDir: args.envDir,
    browser: args.browser,
    url: args.url
  });
  console.log(
    JSON.stringify(
      {
        outDir: summary.outDir,
        media: summary.media,
        shotCount: summary.shotCount,
        durationMs: summary.durationMs,
        consoleErrorCount: summary.consoleErrorCount,
        failedRequestCount: summary.failedRequestCount,
        axeTotalViolations: summary.axeTotalViolations,
        skippedPrintViews: summary.skippedPrintViews,
        axeTop10: summary.axeTop10
      },
      null,
      2
    )
  );
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
