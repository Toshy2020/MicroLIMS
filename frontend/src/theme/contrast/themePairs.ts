import type { Theme } from "@mui/material/styles";
import { brandColors, getTheme } from "..";
import type { ContrastPair } from "./ratchet";

function focusRing(theme: Theme): string {
  const baseline = theme.components?.MuiCssBaseline?.styleOverrides;
  const rule = typeof baseline === "object" ? baseline["*:focus-visible"] : undefined;
  const outline = typeof rule === "object" && rule !== null && "outline" in rule ? rule.outline : undefined;
  // The theme defines the outline as a CSS shorthand (width, style, color).
  const color = typeof outline === "string" ? /^\S+\s+solid\s+(.+)$/.exec(outline)?.[1] : undefined;
  if (!color) throw new Error("Cannot resolve the theme's focus-visible outline color.");
  return color;
}

function themePairs(name: string, theme: Theme): ContrastPair[] {
  const { palette, custom: { status, chrome, surface, border } } = theme;
  const { paper, default: page } = palette.background;
  const pairs: ContrastPair[] = [];
  const add = (id: string, fg: string, bg: string, threshold: ContrastPair["threshold"] = 4.5, under?: string) => {
    pairs.push({ id: `${name}:${id}`, fg, bg, threshold, under });
  };

  for (const key of ["primary", "secondary", "disabled"] as const) {
    add(`text.${key}/default`, palette.text[key], page);
    add(`text.${key}/paper`, palette.text[key], paper);
  }
  const ring = focusRing(theme);
  for (const key of ["sunken", "raised"] as const) {
    add(`text.primary/surface.${key}`, palette.text.primary, surface[key]);
    add(`text.secondary/surface.${key}`, palette.text.secondary, surface[key]);
    add(`focusRing/surface.${key}`, ring, surface[key], 3);
  }
  add("border.strong/paper", border.strong, paper, 3);
  add("border.strong/surface.sunken", border.strong, surface.sunken, 3);
  add("border.subtle/paper", border.subtle, paper, "decorative");
  add("border.subtle/surface.sunken", border.subtle, surface.sunken, "decorative");
  for (const [tone, colors] of Object.entries(status)) {
    add(`status.${tone}.text/bg`, colors.text, colors.bg, 4.5, paper);
    add(`status.${tone}.border/paper`, colors.border, paper, 3);
  }
  for (const key of ["primary", "secondary", "error", "warning", "info", "success"] as const) {
    const { main, contrastText } = palette[key];
    add(`${key}.contrastText/main`, contrastText, main, 4.5, paper);
    add(`${key}.main/paper`, main, paper);
  }
  for (const state of ["hover", "selected", "focus"] as const) {
    add(`text.primary/action.${state}`, palette.text.primary, palette.action[state], 4.5, paper);
  }
  add("focusRing/paper", ring, paper, 3);
  add("divider/paper", palette.divider, paper, 3);
  // The resting outline is an inline MUI color. These states use palette values.
  add("outlinedInput.hover/paper", palette.text.primary, paper, 3);
  add("outlinedInput.focus/paper", palette.primary.main, paper, 3);
  add("outlinedInput.error/paper", palette.error.main, paper, 3);
  add("outlinedInput.disabled/paper", palette.action.disabled, paper, 3);

  add("chrome.topbarText/topbarBg", chrome.topbarText, chrome.topbarBg);
  add("chrome.topbarMutedText/topbarBg", chrome.topbarMutedText, chrome.topbarBg);
  add("chrome.topbarMutedText/topbarControlBg", chrome.topbarMutedText, chrome.topbarControlBg, 4.5, chrome.topbarBg);
  add("chrome.topbarMutedText/topbarControlHoverBg", chrome.topbarMutedText, chrome.topbarControlHoverBg, 4.5, chrome.topbarBg);
  add("chrome.topbarSwitchTrack/topbarBg", chrome.topbarSwitchTrack, chrome.topbarBg, 3);
  add("chrome.brandAccent/topbarBg", chrome.brandAccent, chrome.topbarBg);
  add("chrome.sidebarText/sidebarBg", chrome.sidebarText, chrome.sidebarBg);
  add("chrome.sidebarActiveText/sidebarActiveBg", chrome.sidebarActiveText, chrome.sidebarActiveBg, 4.5, chrome.sidebarBg);
  add("chrome.sidebarActiveBorder/sidebarBg", chrome.sidebarActiveBorder, chrome.sidebarBg, 3);
  add("chrome.sidebarActiveBorder/sidebarActiveBg", chrome.sidebarActiveBorder, chrome.sidebarActiveBg, 3, chrome.sidebarBg);
  add("chrome.tableHeaderText/tableHeaderBg", chrome.tableHeaderText, chrome.tableHeaderBg, 4.5, paper);
  if (theme.palette.mode === "dark") {
    add("chrome.tableHeaderText/surface.sunken", chrome.tableHeaderText, surface.sunken);
  }

  // Deduplicate matching uses across components, keeping different surface
  // and threshold combinations (for example KPI numbers versus table text).
  const brand = brandColors;
  add("brand.commonWhite/sectionTitle", palette.common.white, brand.sectionTitle);
  add("brand.avatarText/sectionTitle", page, brand.sectionTitle);
  add("brand.primaryContrastText/sectionTitle", palette.primary.contrastText, brand.sectionTitle);
  add("brand.commonWhite/pageTitle", palette.common.white, brand.pageTitle);
  add("brand.primaryContrastText/pageTitle", palette.primary.contrastText, brand.pageTitle);
  add("brand.pageTitle/status.purple.bg", brand.pageTitle, status.purple.bg, 4.5, paper);
  add("brand.sectionTitle/paper", brand.sectionTitle, paper);
  add("brand.sectionTitle.border/paper", brand.sectionTitle, paper, 3);
  add("brand.sectionTitle.border/default", brand.sectionTitle, page, 3);
  add("brand.sectionTitle.graphic/status.purple.bg", brand.sectionTitle, status.purple.bg, 3, paper);
  add("brand.sectionTitle/status.purple.bg", brand.sectionTitle, status.purple.bg, 4.5, paper);
  add("brand.sectionTitle.graphic/divider", brand.sectionTitle, palette.divider, 3, paper);
  add("brand.sectionTitle/causeBadgeBg", brand.sectionTitle, brand.causeBadgeBg);
  add("brand.causeBadgeText/causeBadgeBg", brand.causeBadgeText, brand.causeBadgeBg);
  add("brand.err/paper", brand.err, paper);
  add("brand.err.graphic/paper", brand.err, paper, 3);
  add("brand.err/default", brand.err, page);
  add("brand.err/status.detected.bg", brand.err, status.detected.bg, 4.5, paper);
  add("brand.err.largeOrIcon/status.detected.bg", brand.err, status.detected.bg, 3, paper);
  add("brand.ok/paper", brand.ok, paper);
  add("brand.ok.icon/paper", brand.ok, paper, 3);
  add("brand.ok/default", brand.ok, page);
  add("brand.ok.large/default", brand.ok, page, 3);
  add("brand.ok/status.notDetected.bg", brand.ok, status.notDetected.bg, 4.5, paper);
  add("brand.ok.largeOrIcon/status.notDetected.bg", brand.ok, status.notDetected.bg, 3, paper);
  add("brand.badgePM/paper", brand.badgePM, paper);
  add("brand.badgePM.large/default", brand.badgePM, page, 3);
  add("brand.badgePM/status.inconclusive.bg", brand.badgePM, status.inconclusive.bg, 4.5, paper);
  add("brand.badgePM.largeOrIcon/status.inconclusive.bg", brand.badgePM, status.inconclusive.bg, 3, paper);
  return pairs;
}

export function getThemePairs(): ContrastPair[] {
  return [
    ...themePairs("light", getTheme("light")),
    ...themePairs("dark", getTheme("dark")),
    ...themePairs("bench-light", getTheme("light", true)),
    ...themePairs("bench-dark", getTheme("dark", true))
  ];
}
