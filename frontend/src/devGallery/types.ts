import type { ReactNode } from "react";

export const GALLERY_STATES = [
  "empty",
  "loading",
  "populated",
  "partialOutage",
  "overflow",
  "error",
  "locked",
  "focusHover",
  "signature",
] as const;

export type GalleryState = (typeof GALLERY_STATES)[number];

export type GalleryThemeMode = "light" | "dark";
export type GalleryDensityMode = "office" | "bench";
export type GalleryDirectionMode = "ltr" | "rtl";

export interface GalleryViewConfig {
  theme: GalleryThemeMode;
  density: GalleryDensityMode;
  dir: GalleryDirectionMode;
  component: string;
  state: GalleryState | "all";
}

export interface GalleryExample {
  description?: string;
  render: () => ReactNode;
}

export interface GalleryNotApplicable {
  notApplicable: string;
}

export type GalleryCell = GalleryExample | GalleryNotApplicable;

export interface GalleryComponentEntry {
  id: string;
  name: string;
  source: string;
  summary: string;
  states: Record<GalleryState, GalleryCell>;
}

export function isNotApplicable(cell: GalleryCell): cell is GalleryNotApplicable {
  return "notApplicable" in cell;
}

export function galleryCellId(component: string, state: GalleryState): string {
  return `gallery-cell-${component}-${state}`;
}

export function isGalleryState(value: string): value is GalleryState {
  return (GALLERY_STATES as readonly string[]).includes(value);
}

export function readGalleryConfig(search: string): GalleryViewConfig {
  const params = new URLSearchParams(search);
  const rawTheme = params.get("theme");
  const rawDensity = params.get("density");
  const rawDir = params.get("dir");
  const rawComponent = params.get("component") ?? "all";
  const rawState = params.get("state") ?? "all";

  return {
    theme: rawTheme === "dark" ? "dark" : "light",
    density: rawDensity === "bench" ? "bench" : "office",
    dir: rawDir === "rtl" ? "rtl" : "ltr",
    component: rawComponent || "all",
    state: rawState !== "all" && isGalleryState(rawState) ? rawState : "all",
  };
}

export function writeGalleryConfig(config: GalleryViewConfig): string {
  const params = new URLSearchParams();
  params.set("theme", config.theme);
  params.set("density", config.density);
  params.set("dir", config.dir);
  if (config.component !== "all") params.set("component", config.component);
  if (config.state !== "all") params.set("state", config.state);
  return `?${params.toString()}`;
}
