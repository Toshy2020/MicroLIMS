/**
 * Converts a route path (with optional query string) into a stable single-segment slug.
 * Uses single hyphens internally so `--` stays an unambiguous segment separator.
 * @param {string} routePath
 * @returns {string}
 */
export function routeSlugFromPath(routePath) {
  if (typeof routePath !== "string" || !routePath.trim()) {
    throw new Error("Route path must be a non-empty string.");
  }

  const [rawPath, rawQuery = ""] = routePath.trim().split("?");
  const cleanPath = rawPath
    .replace(/^\/+|\/+$/g, "")
    .replace(/[^a-zA-Z0-9/_-]+/g, "-")
    .replace(/\/+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();

  const base = cleanPath || "root";
  if (!rawQuery.trim()) return base;

  const cleanQuery = rawQuery
    .replace(/[&=]+/g, "-")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();

  return cleanQuery ? `${base}-${cleanQuery}` : base;
}

function sanitizeSegment(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Builds the canonical screenshot filename:
 * `<role>--<route-slug>[--<state>]--<theme>--<width>[--z200][--ar][--bench].png`
 * @param {{
 *   role: string,
 *   routeSlug: string,
 *   state?: string,
 *   theme: "light" | "dark",
 *   width: number,
 *   zoom?: number,
 *   lang?: string,
 *   bench?: boolean | "on" | "off"
 * }} spec
 * @returns {string}
 */
export function buildShotFilename(spec) {
  const role = sanitizeSegment(spec?.role, "role");
  const routeSlug = sanitizeSegment(spec?.routeSlug, "routeSlug");
  const theme = spec?.theme;
  if (theme !== "light" && theme !== "dark") {
    throw new Error(`Invalid theme "${theme}": expected "light" or "dark".`);
  }
  const width = Number(spec?.width);
  if (!Number.isInteger(width) || width <= 0) {
    throw new Error(`Invalid width "${spec?.width}": expected a positive integer.`);
  }

  const parts = [role, routeSlug];
  if (spec?.state && spec.state !== "default") {
    parts.push(sanitizeSegment(spec.state, "state"));
  }
  parts.push(theme, String(width));

  const zoom = spec?.zoom === undefined ? 100 : Number(spec.zoom);
  if (!Number.isFinite(zoom) || zoom <= 0) {
    throw new Error(`Invalid zoom "${spec?.zoom}".`);
  }
  if (zoom !== 100) {
    parts.push(`z${zoom}`);
  }

  const lang = (spec?.lang ?? "en").trim().toLowerCase();
  if (lang && lang !== "en") {
    parts.push(sanitizeSegment(lang, "lang"));
  }

  const isBench = spec?.bench === true || spec?.bench === "on";
  if (isBench) {
    parts.push("bench");
  }

  return `${parts.join("--")}.png`;
}

/**
 * Returns the relative axe JSON report path for a given screenshot filename.
 * @param {string} shotFilename
 * @returns {string}
 */
export function axeFilenameForShot(shotFilename) {
  if (typeof shotFilename !== "string" || !shotFilename.endsWith(".png")) {
    throw new Error(`Expected a .png filename, got "${shotFilename}".`);
  }
  return `axe/${shotFilename.slice(0, -4)}.json`;
}

/**
 * Returns the PDF filename for a given screenshot filename.
 * @param {string} shotFilename
 * @returns {string}
 */
export function pdfFilenameForShot(shotFilename) {
  if (typeof shotFilename !== "string" || !shotFilename.endsWith(".png")) {
    throw new Error(`Expected a .png filename, got "${shotFilename}".`);
  }
  return `${shotFilename.slice(0, -4)}.pdf`;
}

/**
 * Returns the relative rasterised PDF page PNG path for a given screenshot filename and 1-based page number.
 * @param {string} shotFilename
 * @param {number} pageNumber
 * @returns {string}
 */
export function pdfPageFilenameForShot(shotFilename, pageNumber) {
  if (typeof shotFilename !== "string" || !shotFilename.endsWith(".png")) {
    throw new Error(`Expected a .png filename, got "${shotFilename}".`);
  }
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    throw new Error(`Expected a positive integer pageNumber, got "${pageNumber}".`);
  }
  return `pdf-pages/${shotFilename.slice(0, -4)}--page-${pageNumber}.png`;
}
