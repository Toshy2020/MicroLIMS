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
  /** Optional responsive column count overrides for `variant="tiles"`. */
  columns?: KpiStripColumns;
  /** Omit default bottom margin when embedded inside another container. */
  noMargin?: boolean;
  /** Accessible status text announced while loading. */
  loadingLabel?: string;
}

export function KpiStrip({
  tiles,
  loading,
  variant = "tiles",
  ariaLabel,
  columns,
  noMargin = false,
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
      />
    );
  }

  const count = Math.max(tiles.length, 1);
  const statusText = loadingLabel ?? t("breadcrumb.loading");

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
        <Box component="span" role="status" aria-live="polite" sx={visuallyHidden}>
          {statusText}
        </Box>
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
      role="status"
      aria-live="polite"
      sx={{
        display: "grid",
        gridTemplateColumns: summaryTilesGridColumns(count, columns),
        gap: 1.5,
        mb: noMargin ? 0 : 2.5,
        position: "relative"
      }}
    >
      <Box component="span" sx={visuallyHidden}>
        {statusText}
      </Box>
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} variant="rounded" height={84} />
      ))}
    </Box>
  );
}
