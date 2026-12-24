import {
  axeFilenameForShot,
  buildShotFilename,
  pdfFilenameForShot,
  routeSlugFromPath
} from "./naming.mjs";

export const VALID_ROLES = ["analyst", "reviewer", "sectionhead", "qa", "admin", "anon"];
export const VALID_THEMES = ["light", "dark"];
export const VALID_LANGS = ["en", "ar"];
export const VALID_MEDIA = ["screen", "print"];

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
    media: null,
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
    const normalizedKey = key === "env-dir" ? "envDir" : key;
    if (normalizedKey in opts) {
      opts[normalizedKey] = val ?? "";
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

function inferSeedIdKey(routePath) {
  if (typeof routePath !== "string") return null;
  if (routePath.startsWith("/samples/")) return "sampleId";
  if (routePath.startsWith("/media/")) return "mediaId";
  if (routePath.startsWith("/cryovials/")) return "cryovialId";
  return null;
}

/**
 * Resolves a parameterized route path (containing `:id`) from seed-ids.json data.
 * Returns `{ resolved: false, path: null, reason }` if `:id` cannot be resolved.
 * @param {{ path: string, seedIdKey?: string }} route
 * @param {Record<string, unknown> | null | undefined} seedIds
 */
export function resolveSeededRoutePath(route, seedIds) {
  const rawPath = route?.path || "";
  if (!rawPath.includes(":id")) {
    return { resolved: true, path: rawPath, seedIdKey: null, reason: null };
  }

  const key = route.seedIdKey || inferSeedIdKey(rawPath);
  if (!key) {
    return {
      resolved: false,
      path: null,
      seedIdKey: null,
      reason: `Route "${rawPath}" has :id parameter without seedIdKey.`
    };
  }

  const idValue = seedIds && typeof seedIds === "object" ? seedIds[key] : undefined;
  if (idValue === undefined || idValue === null || idValue === "") {
    const skippedReason =
      seedIds && typeof seedIds === "object" && seedIds.skipped && typeof seedIds.skipped === "object"
        ? seedIds.skipped[key]
        : null;
    return {
      resolved: false,
      path: null,
      seedIdKey: key,
      reason: skippedReason || `No "${key}" found in seed-ids.json.`
    };
  }

  return {
    resolved: true,
    path: rawPath.replace(":id", String(idValue)),
    seedIdKey: key,
    reason: null
  };
}

function buildShotEntry(route, resolvedPath, role, state, theme, width, zoom, lang, bench, media) {
  const routeSlug = route.slug || routeSlugFromPath(route.path);
  const filename = buildShotFilename({ role, routeSlug, state, theme, width, zoom, lang, bench });
  const stateActions = Array.isArray(route.actions?.[state]) ? route.actions[state] : [];
  return {
    filename,
    axePath: axeFilenameForShot(filename),
    pdfPath: media === "print" ? pdfFilenameForShot(filename) : null,
    role,
    path: resolvedPath,
    routeTemplate: route.path,
    routeSlug,
    module: route.module,
    print: Boolean(route.print),
    media,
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
 * Expands a route manifest + CLI matrix options into ordered, deduplicated shot specs
 * plus any skipped parameterized routes.
 */
export function expandMatrixWithMeta(manifestRoutes, options = {}) {
  if (!Array.isArray(manifestRoutes) || manifestRoutes.length === 0) {
    throw new Error("Route manifest must be a non-empty array.");
  }

  const preset = (options.preset || "smoke").trim();
  const media = (options.media || "screen").trim().toLowerCase();
  if (!VALID_MEDIA.includes(media)) {
    throw new Error(`Invalid --media value "${options.media}": expected screen or print.`);
  }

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
  } else if (preset === "print") {
    selectedRoutes = manifestRoutes.filter((r) => Boolean(r.print));
  } else if (preset.startsWith("module:")) {
    const mod = preset.slice("module:".length).trim().toLowerCase();
    if (!mod) throw new Error('Invalid preset "module:": module name is required.');
    selectedRoutes = manifestRoutes.filter((r) => String(r.module).toLowerCase() === mod);
  } else if (preset !== "full") {
    throw new Error(`Unknown preset "${preset}": expected smoke, print, full, or module:<name>.`);
  }

  const themes = explicitThemes.length > 0 ? explicitThemes : ["light", "dark"];
  for (const t of themes) {
    if (!VALID_THEMES.includes(t)) throw new Error(`Invalid theme "${t}".`);
  }

  const defaultWidths = preset === "full" ? [1440, 768, 320] : preset === "print" ? [1440] : [1440, 768];
  const widths = Array.isArray(options.widths)
    ? options.widths.map(Number)
    : normalizeWidths(options.widths, defaultWidths);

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
  const skippedRoutes = [];
  const pushUnique = (shot) => {
    if (seen.has(shot.filename)) return;
    seen.add(shot.filename);
    shots.push(shot);
  };

  for (const route of selectedRoutes) {
    const resolved = resolveSeededRoutePath(route, options.seedIds);
    if (!resolved.resolved) {
      skippedRoutes.push({
        path: route.path,
        slug: route.slug || routeSlugFromPath(route.path),
        seedIdKey: resolved.seedIdKey,
        reason: resolved.reason
      });
      continue;
    }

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
                  pushUnique(
                    buildShotEntry(route, resolved.path, role, state, theme, width, zoom, lang, bench, media)
                  );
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
      pushUnique(buildShotEntry(anchorRoute, anchorRoute.path, anchorRole, "default", "light", 1440, 100, "ar", false, media));
      pushUnique(buildShotEntry(anchorRoute, anchorRoute.path, anchorRole, "default", "light", 320, 100, "en", false, media));
      pushUnique(buildShotEntry(anchorRoute, anchorRoute.path, anchorRole, "default", "light", 1440, 200, "en", false, media));
    }
  }

  return { shots, skippedRoutes, media };
}

/**
 * Expands a route manifest + CLI matrix options into an ordered, deduplicated list of shot specs.
 */
export function expandMatrix(manifestRoutes, options = {}) {
  return expandMatrixWithMeta(manifestRoutes, options).shots;
}
