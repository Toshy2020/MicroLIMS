import { useId, type ReactNode } from "react";
import { Box, ButtonBase, Paper, Tooltip, Typography, useTheme } from "@mui/material";
import type { SxProps, Theme } from "@mui/material/styles";
import { visuallyHidden } from "@mui/utils";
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
  /** `null` = not loaded yet (renders a non-breaking space placeholder, never a false 0). */
  value: string | number | null;
  // A tone draws attention (e.g. gaps to fix); omit for a plain count. It
  // colours the icon chip, or the number when there is no icon.
  tone?: StatusTone;
  /** For string values on alarm tones, explicitly opt into the alarming stripe. */
  alarm?: boolean;
  /** `"text"` renders non-numeric statuses such as "No data" at 20 px in `text.secondary`. */
  valueSize?: "number" | "text";
  icon?: ReactNode;
  // Small text after the number ("samples").
  caption?: string;
  // Tooltip and screen-reader explanation of what the tile counts.
  hint?: string;
  /** Optional rich tooltip element (defaults to MUI hover tooltip for `hint` on interactive tiles). */
  tooltip?: ReactNode;
  /** Explicit accessible name override for interactive tiles (e.g. KpiTile). */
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
  /** Optional maximum column count overrides per breakpoint for `variant="tiles"`. */
  columns?: KpiStripColumns;
  /** Omit default bottom margin (`mb: 2.5`) when embedded inside a card or grid cell. */
  noMargin?: boolean;
  /** Stretch the strip grid to fill the parent cell's height (defaults to `noMargin`). */
  fill?: boolean;
}

const GRID_GAP_PX = 12; // theme spacing 1.5

function maxTrack(minCardWidth: number, maxCols: number): string {
  const safeMax = Math.max(maxCols, 1);
  if (safeMax === 1) return "minmax(0, 1fr)";
  const totalGap = (safeMax - 1) * GRID_GAP_PX;
  return `repeat(auto-fit, minmax(min(100%, max(${minCardWidth}px, calc((100% - ${totalGap}px) / ${safeMax}))), 1fr))`;
}

export function summaryTilesGridColumns(count: number, columns?: KpiStripColumns, hasIcons = false) {
  const minWidth = hasIcons ? 150 : 140;
  const safe = Math.max(count, 1);
  if (!columns) {
    // A long strip is split into two even rows, so no tile is left alone in the last one.
    return maxTrack(minWidth, count > 8 ? Math.ceil(count / 2) : count);
  }
  return {
    xs: columns.xs !== undefined ? maxTrack(minWidth, columns.xs) : `repeat(auto-fit, minmax(min(100%, ${minWidth}px), 1fr))`,
    ...(columns.sm !== undefined ? { sm: maxTrack(minWidth, columns.sm) } : {}),
    ...(columns.md !== undefined ? { md: maxTrack(minWidth, columns.md) } : {}),
    ...(columns.lg !== undefined ? { lg: maxTrack(minWidth, columns.lg) } : {}),
    ...(columns.xs === undefined && columns.sm === undefined && columns.md === undefined && columns.lg === undefined
      ? { md: maxTrack(minWidth, safe) }
      : {})
  };
}

function formatSentence(base: string, addition: string): string {
  const trimmed = base.trimEnd();
  if (!trimmed) return addition;
  return trimmed.endsWith(".") ? `${trimmed} ${addition}` : `${trimmed}. ${addition}`;
}

function isAlarmTone(tone?: StatusTone): boolean {
  return tone === "detected" || tone === "inconclusive" || tone === "action";
}

function isTileAlarming(tile: SummaryTile): boolean {
  if (!isAlarmTone(tile.tone)) return false;
  if (typeof tile.value === "number") return tile.value > 0;
  if (typeof tile.value === "string") return tile.alarm === true;
  return false;
}

function buildAccessibleName(
  tile: SummaryTile,
  variant: KpiStripVariant,
  filteringLabel: string
): string | undefined {
  const includeFiltering = variant !== "tabs" && !!tile.active && tile.id !== "all";
  if (tile.ariaLabel !== undefined) {
    return includeFiltering ? formatSentence(tile.ariaLabel, filteringLabel) : tile.ariaLabel;
  }
  // Do not override natural text with aria-label when delta/footer carry content.
  if (tile.delta !== undefined || tile.footer !== undefined) {
    return undefined;
  }
  if (!tile.hint && !includeFiltering && tile.value !== null) {
    return undefined;
  }
  let name = tile.value !== null ? `${tile.label}: ${tile.value}` : tile.label;
  if (tile.caption) {
    name = `${name} ${tile.caption}`;
  }
  if (tile.hint) {
    name = formatSentence(name, tile.hint);
  }
  if (includeFiltering) {
    name = formatSentence(name, filteringLabel);
  }
  return name;
}

function tileTextTag(interactive: boolean): "span" | "p" {
  return interactive ? "span" : "p";
}

function tabDescId(baseId: string, idx: number): string {
  return `${baseId}-tab-desc-${idx}`;
}

function cardDescId(baseId: string, idx: number): string {
  return `${baseId}-tile-desc-${idx}`;
}

function tileValueColor(
  active: boolean,
  activeText: string,
  muted: boolean | undefined,
  isZero: boolean,
  isTextValue: boolean,
  toneText: string | undefined,
  hasIcon: boolean
): string {
  if (active) return activeText;
  if (muted) return "text.disabled";
  if (isZero || isTextValue) return "text.secondary";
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

// Label, value and details of all tiles in a row share the same three grid
// rows (subgrid), so the numbers line up when one label needs more lines. A
// strip that fills its cell keeps plain stretching instead: its extra height
// would otherwise be spread between label and number.
const TILE_ROWS = "span 3";

function tileCellSx(aligned: boolean): SxProps<Theme> {
  if (!aligned) return { display: "flex", minWidth: 0, height: "100%" };
  return { display: "grid", gridRow: TILE_ROWS, gridTemplateRows: "subgrid", minWidth: 0, mb: 1.5 };
}

function tileSurfaceSx(
  theme: Theme,
  active: boolean,
  interactive: boolean,
  minTouchHeight: number,
  alarmingWithoutIcon: boolean,
  toneTokens: { border: string; text: string } | null,
  aligned: boolean
): SxProps<Theme> {
  const activeTokens = theme.custom.status.purple;
  const stripeStyles =
    alarmingWithoutIcon && toneTokens
      ? {
          borderInlineStartWidth: "4px",
          borderInlineStartStyle: "solid",
          borderInlineStartColor: toneTokens.text
        }
      : {};
  const base = {
    p: 1.75,
    minHeight: Math.max(84, minTouchHeight),
    width: "100%",
    minWidth: 0,
    borderRadius: 2,
    border: active ? "2px solid" : "1px solid",
    borderColor: active ? activeTokens.border : alarmingWithoutIcon && toneTokens ? toneTokens.border : "divider",
    ...stripeStyles,
    bgcolor: active ? activeTokens.bg : "background.paper",
    boxShadow: "none",
    textAlign: "start" as const,
    alignItems: "flex-start",
    ...(aligned
      ? { display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gridRow: TILE_ROWS, gridTemplateRows: "subgrid", rowGap: 0.75 }
      : { display: "flex", flexDirection: "column" as const, justifyContent: "flex-start", gap: 0.75, height: "100%" })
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
      borderColor: alarmingWithoutIcon && toneTokens ? toneTokens.border : activeTokens.border,
      ...stripeStyles,
      boxShadow: theme.shadows[2],
      transform: "translateY(-1px)"
    },
    // .text, not .border: the border token is too pale for a 3:1 focus ring.
    "&.Mui-focusVisible": { outline: `2px solid ${activeTokens.text}`, outlineOffset: 2 }
  };
}

function wrapTooltip(
  element: React.ReactElement,
  tile: SummaryTile,
  hasAccessibleNameWithHint: boolean
) {
  if (tile.tooltip !== undefined && tile.tooltip !== null && tile.tooltip !== "") {
    return (
      <Tooltip title={tile.tooltip} arrow describeChild>
        {element}
      </Tooltip>
    );
  }
  if (tile.hint && hasAccessibleNameWithHint) {
    return (
      <Tooltip title={tile.hint} disableInteractive>
        {element}
      </Tooltip>
    );
  }
  if (tile.hint) {
    return (
      <Tooltip title={tile.hint} arrow describeChild>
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
  noMargin = false,
  fill
}: SummaryTilesProps) {
  const baseId = useId();
  const theme = useTheme();
  const { t } = useTranslation();
  const activeTokens = theme.custom.status.purple;
  const filteringLabel = t("components.summaryTiles.filtering");
  const minTouchHeight = theme.custom.bench ? BENCH_MIN_TARGET : 48;
  const shouldFill = fill ?? noMargin;
  const hasIcons = tiles.some((tile) => Boolean(tile.icon));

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
        {tiles.map((tile, idx) => {
          const key = tile.id ?? tile.label;
          const active = !!tile.active;
          const isZero = tile.value === 0;
          const hasWork = tile.value !== null && tile.value !== 0;
          const toneText = tile.tone && hasWork ? theme.custom.status[tile.tone].text : undefined;
          const accessibleName = buildAccessibleName(tile, variant, filteringLabel);
          const hasDetails = tile.delta !== undefined || tile.footer !== undefined;
          const hintInName = accessibleName !== undefined && !!tile.hint && tile.ariaLabel === undefined;
          const descId = hasDetails && accessibleName !== undefined ? tabDescId(baseId, idx) : undefined;
          const tabContent = (
            <>
              <Typography
                component="span"
                data-muted={tile.muted ? "true" : tile.muted === false ? "false" : undefined}
                sx={{
                  display: "block",
                  fontSize: tile.valueSize === "text" ? 20 : 22,
                  fontWeight: 700,
                  lineHeight: 1.1,
                  letterSpacing: "-0.02em",
                  fontVariantNumeric: "tabular-nums",
                  color: isZero || tile.muted || tile.valueSize === "text" ? "text.secondary" : toneText ?? "text.primary"
                }}
              >
                {tile.value === null ? (
                  <Box component="span" aria-hidden="true" sx={{ display: "inline-block", minWidth: "1ch" }}>
                    {"\u00A0"}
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
              {hasDetails && (
                <Box component="span" id={descId} sx={{ display: "block" }}>
                  {tile.delta}
                  {tile.footer}
                </Box>
              )}
            </>
          );

          const tabSx = tabButtonSx(theme, active, minTouchHeight);
          const control = tile.to ? (
            <ButtonBase
              component={Link}
              to={tile.to}
              aria-label={accessibleName}
              aria-describedby={descId}
              aria-current={active ? "page" : undefined}
              sx={tabSx}
            >
              {tabContent}
            </ButtonBase>
          ) : (
            <ButtonBase
              onClick={tile.onClick}
              aria-label={accessibleName}
              aria-describedby={descId}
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
              {wrapTooltip(control, tile, hintInName)}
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
        gridTemplateColumns: summaryTilesGridColumns(tiles.length, columns, hasIcons),
        // Aligned tiles carry the space between rows themselves (mb 1.5 each).
        ...(shouldFill
          ? { gap: 1.5, mb: noMargin ? 0 : 2.5, height: "100%", flex: 1 }
          : { columnGap: 1.5, rowGap: 0, mb: noMargin ? -1.5 : 1 })
      }}
    >
      {tiles.map((tile, idx) => {
        const key = tile.id ?? tile.label;
        const toneTokens = tile.tone ? theme.custom.status[tile.tone] : null;
        const interactive = !!(tile.onClick || tile.to);
        const active = !!tile.active;
        const isAllTile = tile.id === "all";
        const showFiltering = active && !isAllTile;
        const alarmingWithoutIcon = !active && !tile.icon && isTileAlarming(tile);
        const isTextValue = tile.valueSize === "text";
        const valueColor = tileValueColor(
          active,
          activeTokens.text,
          tile.muted,
          tile.value === 0,
          isTextValue,
          toneTokens?.text,
          !!tile.icon
        );
        const surfaceSx = tileSurfaceSx(theme, active, interactive, minTouchHeight, alarmingWithoutIcon, toneTokens, !shouldFill);
        const accessibleName = interactive ? buildAccessibleName(tile, variant, filteringLabel) : undefined;
        const hasDetails = tile.delta !== undefined || tile.footer !== undefined;
        const hintInName = accessibleName !== undefined && !!tile.hint && tile.ariaLabel === undefined;
        const descId = interactive && hasDetails && accessibleName !== undefined ? cardDescId(baseId, idx) : undefined;
        const staticHiddenNote = !interactive ? (tile.tooltip ?? tile.hint) : undefined;
        const interactiveHiddenHint = interactive && accessibleName === undefined && !tile.tooltip && tile.hint ? tile.hint : undefined;
        const textTag = tileTextTag(interactive);

        const content = (
          <>
            <Box
              component={interactive ? "span" : "div"}
              sx={{
                display: "flex",
                flexWrap: "wrap-reverse",
                alignItems: "flex-end", // wrap-reverse turns the axis round: this is the top
                justifyContent: "space-between",
                gap: 0.75,
                width: "100%"
              }}
            >
              <Typography
                component={textTag}
                sx={{
                  display: "block",
                  // Basis 0: the icon moves above the label only when the longest word does not fit beside it.
                  flex: "1 1 0",
                  fontSize: 12.5,
                  fontWeight: 600,
                  lineHeight: 1.3,
                  overflowWrap: "break-word",
                  color: active ? activeTokens.text : "text.secondary"
                }}
              >
                {tile.label}
              </Typography>
              {tile.icon && (
                <Box
                  component={interactive ? "span" : "div"}
                  aria-hidden="true"
                  sx={{
                    display: "grid",
                    placeItems: "center",
                    width: 28,
                    height: 28,
                    flexShrink: 0,
                    marginInlineStart: "auto",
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
            <Box
              component={interactive ? "span" : "div"}
              sx={{ display: "flex", alignItems: "baseline", gap: 0.75, flexWrap: "wrap", width: "100%", minWidth: 0 }}
            >
              <Typography
                component={textTag}
                data-muted={tile.muted === undefined ? undefined : tile.muted ? "true" : "false"}
                sx={{
                  display: "block",
                  fontSize: isTextValue ? 20 : 24,
                  fontWeight: 700,
                  lineHeight: 1.1,
                  letterSpacing: "-0.02em",
                  fontVariantNumeric: "tabular-nums",
                  color: valueColor
                }}
              >
                {tile.value === null ? (
                  <Box component="span" aria-hidden="true" sx={{ display: "inline-block", minWidth: "1ch" }}>
                    {"\u00A0"}
                  </Box>
                ) : (
                  tile.value
                )}
              </Typography>
              {tile.caption && (
                <Typography component={textTag} sx={{ display: "block", fontSize: 12, color: "text.secondary", overflowWrap: "break-word" }}>
                  {tile.caption}
                </Typography>
              )}
              {showFiltering && (
                <Typography component={textTag} sx={{ display: "block", fontSize: 12, fontWeight: 600, color: activeTokens.text }}>
                  {filteringLabel}
                </Typography>
              )}
            </Box>
            {hasDetails && (
              <Box
                component={interactive ? "span" : "div"}
                id={descId}
                sx={{ display: "flex", flexDirection: "column", gap: 0.75, width: "100%", minWidth: 0 }}
              >
                {tile.delta !== undefined && (
                  <Box component={interactive ? "span" : "div"} sx={{ display: "block", width: "100%", minWidth: 0 }}>
                    {tile.delta}
                  </Box>
                )}
                {tile.footer !== undefined && (
                  <Box component={interactive ? "span" : "div"} sx={{ display: "block", width: "100%", minWidth: 0 }}>
                    {tile.footer}
                  </Box>
                )}
              </Box>
            )}
            {interactiveHiddenHint && (
              <Box component="span" sx={visuallyHidden}>
                {interactiveHiddenHint}
              </Box>
            )}
            {staticHiddenNote && (
              <Box component="span" sx={visuallyHidden}>
                {staticHiddenNote}
              </Box>
            )}
          </>
        );

        if (tile.to) {
          return (
            <Box key={key} sx={tileCellSx(!shouldFill)}>
              {wrapTooltip(
                <ButtonBase
                  component={Link}
                  to={tile.to}
                  aria-label={accessibleName}
                  aria-describedby={descId}
                  sx={surfaceSx}
                >
                  {content}
                </ButtonBase>,
                tile,
                hintInName
              )}
            </Box>
          );
        }
        if (tile.onClick) {
          return (
            <Box key={key} sx={tileCellSx(!shouldFill)}>
              {wrapTooltip(
                <ButtonBase
                  onClick={tile.onClick}
                  aria-label={accessibleName}
                  aria-describedby={descId}
                  aria-pressed={tile.active === undefined ? undefined : active}
                  sx={surfaceSx}
                >
                  {content}
                </ButtonBase>,
                tile,
                hintInName
              )}
            </Box>
          );
        }
        return (
          <Box key={key} sx={tileCellSx(!shouldFill)}>
            {wrapTooltip(
              <Paper sx={surfaceSx}>
                {content}
              </Paper>,
              tile,
              false
            )}
          </Box>
        );
      })}
    </Box>
  );
}
