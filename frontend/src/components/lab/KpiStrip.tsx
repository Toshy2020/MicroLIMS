import { Box, Skeleton } from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import { useTranslation } from "../../i18n";
import {
  SummaryTiles,
  summaryTilesGridColumns,
  type KpiStripColumns,
  type KpiStripVariant,
  type SummaryTile
} from "./SummaryTiles";

export interface KpiStripProps {
  tiles: SummaryTile[];
  loading?: boolean;
  variant?: KpiStripVariant;
  /** Landmark `aria-label` when `variant="tabs"`. */
  ariaLabel?: string;
  /** Optional maximum column count overrides per breakpoint for `variant="tiles"`. */
  columns?: KpiStripColumns;
  /** Omit default bottom margin when embedded inside another container. */
  noMargin?: boolean;
  /** Stretch the strip grid to fill the parent cell's height (defaults to `noMargin`). */
  fill?: boolean;
  /** Accessible status text announced while loading; pass `null` to suppress when the page announces loading itself. */
  loadingLabel?: string | null;
}

export function KpiStrip({
  tiles,
  loading,
  variant = "tiles",
  ariaLabel,
  columns,
  noMargin = false,
  fill,
  loadingLabel
}: KpiStripProps) {
  const { t } = useTranslation();

  if (!loading) {
    return (
      <SummaryTiles
        tiles={tiles}
        variant={variant}
        ariaLabel={ariaLabel}
        columns={columns}
        noMargin={noMargin}
        fill={fill}
      />
    );
  }

  const count = Math.max(tiles.length, 1);
  const hasIcons = tiles.some((tile) => Boolean(tile.icon));
  const shouldFill = fill ?? noMargin;
  const statusText = loadingLabel === null ? null : (loadingLabel ?? t("breadcrumb.loading"));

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
          bgcolor: "background.paper",
          position: "relative"
        }}
      >
        {statusText !== null && (
          <Box component="span" role="status" aria-live="polite" sx={visuallyHidden}>
            {statusText}
          </Box>
        )}
        {Array.from({ length: count }).map((_, i) => (
          <Skeleton
            key={i}
            variant="rectangular"
            height={56}
            sx={{
              flex: "1 0 auto",
              minWidth: 120,
              borderInlineEnd: i < count - 1 ? "1px solid" : "none",
              borderInlineEndColor: "divider"
            }}
          />
        ))}
      </Box>
    );
  }

  // Same grid columns as SummaryTiles so the layout does not jump when data arrives.
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: summaryTilesGridColumns(count, columns, hasIcons),
        gap: 1.5,
        mb: noMargin ? 0 : 2.5,
        position: "relative",
        ...(shouldFill ? { height: "100%", flex: 1 } : {})
      }}
    >
      {statusText !== null && (
        <Box component="span" role="status" aria-live="polite" sx={visuallyHidden}>
          {statusText}
        </Box>
      )}
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} variant="rounded" height={84} />
      ))}
    </Box>
  );
}
