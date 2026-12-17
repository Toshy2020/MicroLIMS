import { axeFilenameForShot, buildShotFilename, routeSlugFromPath } from "./naming.mjs";

export const VALID_ROLES = ["analyst", "reviewer", "sectionhead", "qa", "admin", "anon"];
export const VALID_THEMES = ["light", "dark"];
export const VALID_LANGS = ["en", "ar"];

export function parseCsvArg(raw) {
  if (raw === undefined || raw === null || raw === "") return [];
  return String(raw)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Computes the Playwright viewport + deviceScaleFactor for a capture spec.
 * - Width 320: reflow check (320 x 720, scale 1)
 * - Zoom 200%: 1280 CSS px window at deviceScaleFactor 2 => 640 CSS px viewport (640 x 450, scale 2)
 * - Width 768: tablet portrait (768 x 1024, scale 1)
 * - Width 1440: desktop (1440 x 900, scale 1)
 * @param {number} width
 * @param {number} zoom
 * @returns {{ width: number, height: number, deviceScaleFactor: number }}
 */
export function computeViewport(width, zoom = 100) {
  if (zoom === 200) {
    return { width: 640, height: 450, deviceScaleFactor: 2 };
  }
  if (width === 320) {
    return { width: 320, height: 720, deviceScaleFactor: 1 };
  }
  if (width === 768) {
    return { width: 768, height: 1024, deviceScaleFactor: 1 };
  }
  if (width === 1440) {
    return { width: 1440, height: 900, deviceScaleFactor: 1 };
  }
  return {
    width,
    height: width <= 480 ? 720 : width <= 900 ? 1024 : 900,
    deviceScaleFactor: 1
  };
}

/**
 * Parses CLI flags for capture.mjs.
 * @param {string[]} argv
 */
export function parseMatrixArgs(argv) {
  const opts = {
    preset: "smoke",
    roles: null,
    routes: null,
    themes: null,
    widths: null,
    zoom: null,
    lang: null,
    bench: null,
    states: null,
    out: null,
    browser: null,
    url: null,
    envDir: null
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const eqIdx = arg.indexOf("=");
    const key = eqIdx >= 0 ? arg.slice(2, eqIdx) : arg.slice(2);
    const val = eqIdx >= 0 ? arg.slice(eqIdx + 1) : argv[i + 1];
    if (eqIdx < 0 && val !== undefined && !val.startsWith("--")) {
      i++;
    }
    if (key in opts) {
      opts[key] = val ?? "";
    }
  }
  return opts;
}

function normalizeBenchList(rawBench) {
  const items = parseCsvArg(rawBench);
  if (items.length === 0) return [false];
  return items.map((item) => {
    const lower = item.toLowerCase();
    if (lower === "on" || lower === "true") return true;
    if (lower === "off" || lower === "false") return false;
    throw new Error(`Invalid --bench value "${item}": expected on or off.`);
  });
}

export const VALID_ZOOMS = [100, 200];

function normalizeZoomList(rawZoom) {
  const items = parseCsvArg(rawZoom);
  if (items.length === 0) return [100];
  return items.map((item) => {
    const n = Number(item);
    if (!Number.isInteger(n) || !VALID_ZOOMS.includes(n)) {
      throw new Error(`Invalid --zoom value "${item}": expected 100 or 200.`);
    }
    return n;
  });
}

function normalizeWidths(rawWidths, fallback) {
  const items = parseCsvArg(rawWidths);
  if (items.length === 0) return fallback;
  return items.map((item) => {
    const n = Number(item);
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`Invalid --widths value "${item}".`);
    }
    return n;
  });
}

function buildShotEntry(route, role, state, theme, width, zoom, lang, bench) {
  const routeSlug = route.slug || routeSlugFromPath(route.path);
  const filename = buildShotFilename({ role, routeSlug, state, theme, width, zoom, lang, bench });
  const stateActions = Array.isArray(route.actions?.[state]) ? route.actions[state] : [];
  return {
    filename,
    axePath: axeFilenameForShot(filename),
    role,
    path: route.path,
    routeSlug,
    module: route.module,
    state,
    actions: stateActions,
    theme,
    width,
    zoom,
    lang,
    bench,
    viewport: computeViewport(width, zoom)
  };
}

/**
 * Expands a route manifest + CLI matrix options into an ordered, deduplicated list of shot specs.
 * @param {Array<{ path: string, slug?: string, module: string, roles: string[], states?: string[], actions?: Record<string, unknown[]>, smoke?: boolean }>} manifestRoutes
 * @param {{
 *   preset?: string,
 *   roles?: string | string[] | null,
 *   routes?: string | string[] | null,
 *   themes?: string | string[] | null,
 *   widths?: string | number[] | null,
 *   zoom?: string | number[] | null,
 *   lang?: string | string[] | null,
 *   bench?: string | boolean[] | null,
 *   states?: string | string[] | null
 * }} [options]
 */
export function expandMatrix(manifestRoutes, options = {}) {
  if (!Array.isArray(manifestRoutes) || manifestRoutes.length === 0) {
    throw new Error("Route manifest must be a non-empty array.");
  }

  const preset = (options.preset || "smoke").trim();
  const explicitRoles = Array.isArray(options.roles) ? options.roles : parseCsvArg(options.roles);
  const explicitRoutes = Array.isArray(options.routes) ? options.routes : parseCsvArg(options.routes);
  const explicitThemes = Array.isArray(options.themes) ? options.themes : parseCsvArg(options.themes);
  const explicitLangs = Array.isArray(options.lang) ? options.lang : parseCsvArg(options.lang);
  const explicitStates = Array.isArray(options.states) ? options.states : parseCsvArg(options.states);

  let selectedRoutes = manifestRoutes;
  if (explicitRoutes.length > 0) {
    const routeSet = new Set(explicitRoutes);
    selectedRoutes = manifestRoutes.filter(
      (r) => routeSet.has(r.path) || (r.slug && routeSet.has(r.slug))
    );
  } else if (preset === "smoke") {
    selectedRoutes = manifestRoutes.filter((r) => Boolean(r.smoke));
  } else if (preset.startsWith("module:")) {
    const mod = preset.slice("module:".length).trim().toLowerCase();
    if (!mod) throw new Error('Invalid preset "module:": module name is required.');
    selectedRoutes = manifestRoutes.filter((r) => String(r.module).toLowerCase() === mod);
  } else if (preset !== "full") {
    throw new Error(`Unknown preset "${preset}": expected smoke, full, or module:<name>.`);
  }

  const themes = explicitThemes.length > 0 ? explicitThemes : ["light", "dark"];
  for (const t of themes) {
    if (!VALID_THEMES.includes(t)) throw new Error(`Invalid theme "${t}".`);
  }

  const widths = Array.isArray(options.widths)
    ? options.widths.map(Number)
    : normalizeWidths(options.widths, preset === "full" ? [1440, 768, 320] : [1440, 768]);

  const zooms = Array.isArray(options.zoom)
    ? options.zoom.map((item) => {
        const n = Number(item);
        if (!Number.isInteger(n) || !VALID_ZOOMS.includes(n)) {
          throw new Error(`Invalid --zoom value "${item}": expected 100 or 200.`);
        }
        return n;
      })
    : normalizeZoomList(options.zoom);

  const langs = explicitLangs.length > 0 ? explicitLangs : ["en"];
  for (const l of langs) {
    if (!VALID_LANGS.includes(l)) throw new Error(`Invalid language "${l}".`);
  }

  const benches = Array.isArray(options.bench)
    ? options.bench.map(Boolean)
    : normalizeBenchList(options.bench);

  const seen = new Set();
  const shots = [];
  const pushUnique = (shot) => {
    if (seen.has(shot.filename)) return;
    seen.add(shot.filename);
    shots.push(shot);
  };

  for (const route of selectedRoutes) {
    const allowedRoles = Array.isArray(route.roles) ? route.roles : [];
    const rolesForRoute = explicitRoles.length > 0
      ? allowedRoles.filter((r) => explicitRoles.includes(r))
      : allowedRoles;

    const statesForRoute = explicitStates.length > 0
      ? explicitStates
      : (Array.isArray(route.states) && route.states.length > 0 ? route.states : ["default"]);

    for (const role of rolesForRoute) {
      if (!VALID_ROLES.includes(role)) {
        throw new Error(`Invalid role "${role}" in route "${route.path}".`);
      }
      for (const state of statesForRoute) {
        for (const theme of themes) {
          for (const width of widths) {
            for (const zoom of zooms) {
              for (const lang of langs) {
                for (const bench of benches) {
                  pushUnique(buildShotEntry(route, role, state, theme, width, zoom, lang, bench));
                }
              }
            }
          }
        }
      }
    }
  }

  // Smoke preset requires: 5 roles x home route + receiving register, light+dark,
  // 1440+768, en, PLUS one ar shot, one 320 reflow shot, and one z200 zoom shot.
  const hasExplicitMatrixOverrides =
    explicitRoles.length > 0 ||
    explicitRoutes.length > 0 ||
    explicitThemes.length > 0 ||
    Boolean(options.widths) ||
    Boolean(options.zoom) ||
    explicitLangs.length > 0 ||
    Boolean(options.bench);

  if (preset === "smoke" && !hasExplicitMatrixOverrides && selectedRoutes.length > 0) {
    const anchorRoute = selectedRoutes.find((r) => r.path === "/my-work") ?? selectedRoutes[0];
    const anchorRole = anchorRoute.roles.includes("analyst") ? "analyst" : anchorRoute.roles[0];
    if (anchorRole) {
      pushUnique(buildShotEntry(anchorRoute, anchorRole, "default", "light", 1440, 100, "ar", false));
      pushUnique(buildShotEntry(anchorRoute, anchorRole, "default", "light", 320, 100, "en", false));
      pushUnique(buildShotEntry(anchorRoute, anchorRole, "default", "light", 1440, 200, "en", false));
    }
  }

  return shots;
}
