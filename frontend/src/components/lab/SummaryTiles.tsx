import type { ReactNode } from "react";
import { Box, ButtonBase, Paper, Tooltip, Typography, useTheme } from "@mui/material";
import type { SxProps, Theme } from "@mui/material/styles";
import { Link } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { BENCH_MIN_TARGET } from "../../theme/benchTheme";
import type { StatusTone } from "../../theme/statusTokens";

export type KpiStripVariant = "tiles" | "tabs";

export interface KpiStripColumns {
  xs?: number;
  sm?: number;
  md?: number;
  lg?: number;
}

export interface SummaryTile {
  /** Stable React key; falls back to `label` when omitted. */
  id?: string;
  label: string;
  /** `null` = not loaded yet (renders a fixed-width blank, never a false 0). */
  value: string | number | null;
  // A tone draws attention (e.g. gaps to fix); omit for a plain count. It
  // colours the icon chip, or the number when there is no icon.
  tone?: StatusTone;
  icon?: ReactNode;
  // Small text after the number ("samples").
  caption?: string;
  // Tooltip and screen-reader explanation of what the tile counts.
  hint?: string;
  /** Optional rich tooltip element (defaults to native `title={hint}` when omitted). */
  tooltip?: ReactNode;
  /** Explicit accessible name override for interactive tiles. */
  ariaLabel?: string;
  /** Optional comparison/delta line beneath the value. */
  delta?: ReactNode;
  /** Optional footer slot (progress bar, gap chips, flags, extra lines, description). */
  footer?: ReactNode;
  /** Mutes the value text (e.g. too few records to judge) and sets `data-muted`. */
  muted?: boolean;
  // A tile acts as a filter (onClick, with `active` while it filters) or as
  // a link to the list behind the number (to).
  onClick?: () => void;
  active?: boolean;
  to?: string;
}

export interface SummaryTilesProps {
  tiles: SummaryTile[];
  variant?: KpiStripVariant;
  /** Landmark `aria-label` when `variant="tabs"` (renders `<nav>`). */
  ariaLabel?: string;
  /** Optional responsive column count overrides for `variant="tiles"`. */
  columns?: KpiStripColumns;
  /** Omit default bottom margin (`mb: 2.5`) when embedded inside a card or grid cell. */
  noMargin?: boolean;
}

export function summaryTilesGridColumns(count: number, columns?: KpiStripColumns) {
  const safe = Math.max(count, 1);
  return {
    xs: `repeat(${columns?.xs ?? Math.min(safe, 2)}, minmax(0, 1fr))`,
    sm: `repeat(${columns?.sm ?? Math.min(safe, 3)}, minmax(0, 1fr))`,
    md: `repeat(${columns?.md ?? safe}, minmax(0, 1fr))`,
    ...(columns?.lg !== undefined ? { lg: `repeat(${columns.lg}, minmax(0, 1fr))` } : {})
  };
}

function formatSentence(base: string, addition: string): string {
  const trimmed = base.trimEnd();
  if (!trimmed) return addition;
  return trimmed.endsWith(".") ? `${trimmed} ${addition}` : `${trimmed}. ${addition}`;
}

function buildAccessibleName(tile: SummaryTile, filteringLabel: string): string | undefined {
  if (tile.ariaLabel !== undefined) {
    return tile.active ? formatSentence(tile.ariaLabel, filteringLabel) : tile.ariaLabel;
  }
  if (!tile.hint && !tile.active && tile.value !== null) {
    return undefined;
  }
  let name = tile.value !== null ? `${tile.label}: ${tile.value}` : tile.label;
  if (tile.caption) {
    name = `${name} ${tile.caption}`;
  }
  if (tile.hint) {
    name = formatSentence(name, tile.hint);
  }
  if (tile.active) {
    name = formatSentence(name, filteringLabel);
  }
  return name;
}

function isAlarmTone(tone?: StatusTone): boolean {
  return tone === "detected" || tone === "inconclusive" || tone === "action";
}

function tileValueColor(
  active: boolean,
  activeText: string,
  muted: boolean | undefined,
  toneText: string | undefined,
  hasIcon: boolean
): string {
  if (active) return activeText;
  if (muted) return "text.disabled";
  if (toneText && !hasIcon) return toneText;
  return "text.primary";
}

function tabButtonSx(theme: Theme, active: boolean, minTouchHeight: number): SxProps<Theme> {
  const activeTokens = theme.custom.status.purple;
  return {
    flex: "1 0 auto",
    minWidth: 120,
    minHeight: minTouchHeight,
    display: "grid",
    justifyItems: "start",
    gap: 0.25,
    px: 2,
    pt: 1.25,
    pb: 1,
    textAlign: "start",
    borderBottom: "3px solid",
    borderColor: active ? "primary.main" : "transparent",
    bgcolor: active ? activeTokens.bg : "transparent",
    transition: theme.transitions.create(["background-color", "border-color"], {
      duration: 150,
      easing: "cubic-bezier(0.4, 0, 0.2, 1)"
    }),
    "&:hover": { bgcolor: active ? activeTokens.bg : "action.hover" },
    "&.Mui-focusVisible": { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: -2 }
  };
}

function tileSurfaceSx(
  theme: Theme,
  active: boolean,
  interactive: boolean,
  isZero: boolean,
  minTouchHeight: number,
  alarmingWithoutIcon: boolean,
  toneTokens: { border: string; text: string } | null
): SxProps<Theme> {
  const activeTokens = theme.custom.status.purple;
  const base = {
    p: 1.75,
    minHeight: Math.max(84, minTouchHeight),
    width: "100%",
    height: "100%",
    minWidth: 0,
    borderRadius: 2,
    border: active ? "2px solid" : "1px solid",
    borderColor: active ? activeTokens.border : alarmingWithoutIcon && toneTokens ? toneTokens.border : "divider",
    ...(alarmingWithoutIcon && toneTokens
      ? {
          borderInlineStartWidth: "4px",
          borderInlineStartStyle: "solid",
          borderInlineStartColor: toneTokens.text
        }
      : {}),
    bgcolor: active ? activeTokens.bg : "background.paper",
    boxShadow: "none",
    textAlign: "start" as const,
    display: "flex",
    flexDirection: "column" as const,
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 1,
    // A zero is not worth pulling the eye toward, but the tile stays
    // usable so the filter or list is still reachable.
    opacity: interactive && isZero && !active ? 0.7 : 1
  };
  if (!interactive) return base;
  return {
    ...base,
    cursor: "pointer",
    transition: theme.transitions.create(["border-color", "box-shadow", "transform"], {
      duration: 180,
      easing: "cubic-bezier(0.4, 0, 0.2, 1)"
    }),
    "&:hover": {
      borderColor: activeTokens.border,
      boxShadow: "0 4px 12px rgba(31, 35, 53, 0.08)",
      transform: "translateY(-1px)"
    },
    // .text, not .border: the border token is too pale for a 3:1 focus ring.
    "&.Mui-focusVisible": { outline: `2px solid ${activeTokens.text}`, outlineOffset: 2 }
  };
}

function wrapTooltip(element: React.ReactElement, tile: SummaryTile, useNativeTitle: boolean) {
  if (tile.tooltip !== undefined && tile.tooltip !== null && tile.tooltip !== "") {
    return (
      <Tooltip title={tile.tooltip} arrow describeChild>
        {element}
      </Tooltip>
    );
  }
  if (!useNativeTitle && tile.hint) {
    return (
      <Tooltip title={tile.hint} disableInteractive>
        {element}
      </Tooltip>
    );
  }
  return element;
}

// The one KPI tile in the app: label, number, optional icon chip, delta and
// footer slots. Workspaces, dashboards, inventories, document control and
// configuration pages draw their counts with it, so a number looks the same
// wherever it appears.
export function SummaryTiles({
  tiles,
  variant = "tiles",
  ariaLabel,
  columns,
  noMargin = false
}: SummaryTilesProps) {
  const theme = useTheme();
  const { t } = useTranslation();
  const activeTokens = theme.custom.status.purple;
  const filteringLabel = t("components.summaryTiles.filtering");
  const minTouchHeight = theme.custom.bench ? BENCH_MIN_TARGET : 48;

  if (variant === "tabs") {
    return (
      <Box
        component="nav"
        aria-label={ariaLabel}
        sx={{
          display: "flex",
          overflowX: "auto",
          mb: noMargin ? 0 : 2,
          border: "1px solid",
          borderColor: "divider",
          borderRadius: 2,
          bgcolor: "background.paper"
        }}
      >
        {tiles.map((tile) => {
          const key = tile.id ?? tile.label;
          const active = !!tile.active;
          const isZero = tile.value === 0;
          const hasWork = tile.value !== null && tile.value !== 0;
          const toneText = tile.tone && hasWork ? theme.custom.status[tile.tone].text : undefined;
          const accessibleName = buildAccessibleName(tile, filteringLabel);
          const tabContent = (
            <>
              <Typography
                component="span"
                data-muted={tile.muted ? "true" : tile.muted === false ? "false" : undefined}
                sx={{
                  display: "block",
                  fontSize: 22,
                  fontWeight: 700,
                  lineHeight: 1.1,
                  letterSpacing: "-0.02em",
                  fontVariantNumeric: "tabular-nums",
                  color: isZero || tile.muted ? "text.disabled" : toneText ?? "text.primary"
                }}
              >
                {tile.value === null ? (
                  <Box component="span" aria-hidden="true" sx={{ display: "inline-block", minWidth: "1ch", visibility: "hidden" }}>
                    0
                  </Box>
                ) : (
                  tile.value
                )}
              </Typography>
              <Typography
                component="span"
                sx={{
                  display: "block",
                  fontSize: 12,
                  whiteSpace: "nowrap",
                  color: active ? "text.primary" : "text.secondary",
                  fontWeight: active ? 600 : 400
                }}
              >
                {tile.label}
              </Typography>
              {tile.caption && (
                <Typography component="span" sx={{ display: "block", fontSize: 12, color: "text.secondary" }}>
                  {tile.caption}
                </Typography>
              )}
              {tile.delta}
              {tile.footer}
            </>
          );

          const tabSx = tabButtonSx(theme, active, minTouchHeight);
          const control = tile.to ? (
            <ButtonBase
              component={Link}
              to={tile.to}
              aria-label={accessibleName}
              aria-current={active ? "page" : undefined}
              sx={tabSx}
            >
              {tabContent}
            </ButtonBase>
          ) : (
            <ButtonBase
              onClick={tile.onClick}
              aria-label={accessibleName}
              aria-pressed={tile.active === undefined ? undefined : active}
              sx={tabSx}
            >
              {tabContent}
            </ButtonBase>
          );

          return (
            <Box
              key={key}
              sx={{
                display: "flex",
                flex: "1 0 auto",
                "&:not(:last-of-type) > *": { borderInlineEnd: "1px solid", borderInlineEndColor: "divider" }
              }}
            >
              {wrapTooltip(control, tile, false)}
            </Box>
          );
        })}
      </Box>
    );
  }

  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: summaryTilesGridColumns(tiles.length, columns),
        gap: 1.5,
        mb: noMargin ? 0 : 2.5
      }}
    >
      {tiles.map((tile) => {
        const key = tile.id ?? tile.label;
        const toneTokens = tile.tone ? theme.custom.status[tile.tone] : null;
        const interactive = !!(tile.onClick || tile.to);
        const active = !!tile.active;
        // An empty count is no alarm: the stripe appears only when there is something to act on.
        const hasWork = tile.value !== null && tile.value !== 0 && tile.value !== "0";
        const alarmingWithoutIcon = !active && !tile.icon && hasWork && isAlarmTone(tile.tone);
        const valueColor = tileValueColor(active, activeTokens.text, tile.muted, toneTokens?.text, !!tile.icon);
        const surfaceSx = tileSurfaceSx(theme, active, interactive, tile.value === 0, minTouchHeight, alarmingWithoutIcon, toneTokens);
        const accessibleName = interactive ? buildAccessibleName(tile, filteringLabel) : undefined;
        const nativeTitle = tile.tooltip ? undefined : tile.hint;

        const content = (
          <>
            <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 0.75, width: "100%", minWidth: 0 }}>
              <Typography
                component={interactive ? "span" : "p"}
                sx={{
                  display: "block",
                  fontSize: 12.5,
                  fontWeight: 600,
                  lineHeight: 1.3,
                  minWidth: 0,
                  overflowWrap: "anywhere",
                  color: active ? activeTokens.text : "text.secondary"
                }}
              >
                {tile.label}
              </Typography>
              {tile.icon && (
                <Box
                  aria-hidden
                  sx={{
                    display: "grid",
                    placeItems: "center",
                    width: 28,
                    height: 28,
                    flexShrink: 0,
                    borderRadius: 1.5,
                    color: toneTokens?.text ?? "primary.main",
                    bgcolor: toneTokens?.bg ?? "action.hover",
                    "& svg": { fontSize: 18 }
                  }}
                >
                  {tile.icon}
                </Box>
              )}
            </Box>
            <Box sx={{ display: "flex", alignItems: "baseline", gap: 0.75, flexWrap: "wrap", width: "100%", minWidth: 0 }}>
              <Typography
                component={interactive ? "span" : "p"}
                data-muted={tile.muted === undefined ? undefined : tile.muted ? "true" : "false"}
                sx={{
                  display: "block",
                  fontSize: 24,
                  fontWeight: 700,
                  lineHeight: 1.1,
                  letterSpacing: "-0.02em",
                  fontVariantNumeric: "tabular-nums",
                  color: valueColor
                }}
              >
                {tile.value === null ? (
                  <Box component="span" aria-hidden="true" sx={{ display: "inline-block", minWidth: "1ch", visibility: "hidden" }}>
                    0
                  </Box>
                ) : (
                  tile.value
                )}
              </Typography>
              {tile.caption && (
                <Typography component={interactive ? "span" : "p"} sx={{ display: "block", fontSize: 12, color: "text.secondary", overflowWrap: "anywhere" }}>
                  {tile.caption}
                </Typography>
              )}
              {active && (
                <Typography component={interactive ? "span" : "p"} sx={{ display: "block", fontSize: 12, fontWeight: 600, color: activeTokens.text }}>
                  {filteringLabel}
                </Typography>
              )}
            </Box>
            {tile.delta !== undefined && (
              <Box sx={{ width: "100%", minWidth: 0 }}>
                {tile.delta}
              </Box>
            )}
            {tile.footer !== undefined && (
              <Box sx={{ width: "100%", minWidth: 0 }}>
                {tile.footer}
              </Box>
            )}
          </>
        );

        if (tile.to) {
          return (
            <Box key={key} sx={{ display: "flex", minWidth: 0, height: "100%" }}>
              {wrapTooltip(
                <ButtonBase
                  component={Link}
                  to={tile.to}
                  title={nativeTitle}
                  aria-label={accessibleName}
                  sx={surfaceSx}
                >
                  {content}
                </ButtonBase>,
                tile,
                true
              )}
            </Box>
          );
        }
        if (tile.onClick) {
          return (
            <Box key={key} sx={{ display: "flex", minWidth: 0, height: "100%" }}>
              {wrapTooltip(
                <ButtonBase
                  onClick={tile.onClick}
                  title={nativeTitle}
                  aria-label={accessibleName}
                  aria-pressed={tile.active === undefined ? undefined : active}
                  sx={surfaceSx}
                >
                  {content}
                </ButtonBase>,
                tile,
                true
              )}
            </Box>
          );
        }
        return (
          <Box key={key} sx={{ display: "flex", minWidth: 0, height: "100%" }}>
            {wrapTooltip(
              <Paper title={nativeTitle} sx={surfaceSx}>
                {content}
              </Paper>,
              tile,
              true
            )}
          </Box>
        );
      })}
    </Box>
  );
}
