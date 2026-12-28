import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Box, Button, IconButton, InputAdornment, Paper, Stack, TextField, Tooltip, Typography } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import ClearIcon from "@mui/icons-material/Clear";
import RefreshIcon from "@mui/icons-material/Refresh";
import FilterAltOffOutlinedIcon from "@mui/icons-material/FilterAltOffOutlined";
import { visuallyHidden } from "@mui/utils";
import { useTranslation } from "../../i18n";
import { useFilterSearch } from "./useFilterSearch";

const ANNOUNCE_SETTLE_MS = 400;

export interface FilterBarProps {
  search: string;
  onSearch: (value: string) => void;
  placeholder?: string;
  // Optional accessible name for the search input when it differs from the placeholder.
  searchAriaLabel?: string;
  // Short accessible name for the role="search" landmark (distinguishes two bars on one page).
  label?: string;
  // Extra filter controls (selects, toggles) rendered after the search box.
  children?: ReactNode;
  resultCount?: number;
  // True while results are loading; suppresses live-region result announcements while in flight.
  loading?: boolean;
  onRefresh?: () => void;
  // Disables the refresh button while a load is in flight.
  refreshing?: boolean;
  // Shown only when something is active (including when local search text is non-empty).
  onReset?: () => void;
  resetVisible?: boolean;
  resetLabel?: string;
  // Inside a table's toolbar: no card of its own around the controls.
  embedded?: boolean;
  // Opt-in (phones): where the result count and Refresh are drawn instead of the bar's row.
  // null draws them nowhere; the count is still announced.
  detailsContainer?: HTMLElement | null;
}

export function FilterBar({
  search,
  onSearch,
  placeholder,
  searchAriaLabel,
  label,
  children,
  resultCount,
  loading,
  onRefresh,
  refreshing,
  onReset,
  resetVisible,
  resetLabel,
  embedded = false,
  detailsContainer
}: FilterBarProps) {
  const { t } = useTranslation();
  const searchPlaceholder = placeholder ?? t("components.filterBar.defaultPlaceholder");
  const landmarkLabel = label ?? t("components.filterBar.searchRegion");
  const isLoading = Boolean(loading || refreshing);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const { text, onChange, onKeyDown, onFocus, onBlur, clear, resetLocal } = useFilterSearch({
    search,
    onSearch
  });

  const handleClear = () => {
    clear();
    searchInputRef.current?.focus();
  };

  const handleReset = () => {
    resetLocal();
    onReset?.();
    searchInputRef.current?.focus();
  };

  // Polite live-region announcement: cleared immediately when loading starts,
  // then announces only the new settled count once. Element stays mounted even if resultCount is undefined.
  // It starts empty: a live region is only read out when its text changes after it was mounted.
  const [announcedCount, setAnnouncedCount] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (isLoading || resultCount === undefined) {
      setAnnouncedCount(undefined);
      return;
    }
    const id = window.setTimeout(() => setAnnouncedCount(resultCount), ANNOUNCE_SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [resultCount, isLoading]);

  const details = (
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", marginInlineStart: "auto", flexWrap: "wrap" }}>
          {resultCount !== undefined && (
            <Typography variant="body2" sx={{ color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
              {t("components.filterBar.resultCount", { count: resultCount })}
            </Typography>
          )}
          {onRefresh && (
            <Tooltip title={t("components.filterBar.refresh")}>
              <span>
                <IconButton size="small" onClick={onRefresh} disabled={refreshing} aria-label={t("components.filterBar.refresh")}><RefreshIcon /></IconButton>
              </span>
            </Tooltip>
          )}
        </Stack>
  );

  const isActive = Boolean(text) || (resetVisible !== undefined ? resetVisible : Boolean(search));

  return (
    <Box component={embedded ? "div" : Paper} role="search" aria-label={landmarkLabel} sx={embedded ? { flex: 1, minWidth: 0 } : { p: 2, minWidth: 0 }}>
      {/* useFlexGap: spacing by gap, not child margins - with margins a
          control that wrapped to a new line kept its left margin and sat
          indented under the search box. */}
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
        <TextField
          size="small"
          value={text}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={onFocus}
          onBlur={onBlur}
          placeholder={searchPlaceholder}
          inputRef={searchInputRef}
          sx={embedded
            ? { minWidth: { xs: 0, sm: 220 }, flex: { xs: "1 1 160px", sm: "0 1 240px" } }
            : { minWidth: { xs: 0, sm: 260 }, width: { xs: "100%", sm: "auto" }, maxWidth: "100%" }}
          slotProps={{
            htmlInput: { "aria-label": searchAriaLabel ?? searchPlaceholder },
            input: {
              startAdornment: (
                <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>
              ),
              endAdornment: text ? (
                <InputAdornment position="end">
                  <IconButton size="small" aria-label={t("components.filterBar.clearSearch")} onClick={handleClear} edge="end"><ClearIcon fontSize="small" /></IconButton>
                </InputAdornment>
              ) : undefined
            }
          }}
        />
        {children}
        {onReset && isActive && (
          <Button
            size="small"
            variant="outlined"
            onClick={handleReset}
            startIcon={<FilterAltOffOutlinedIcon fontSize="small" />}
            sx={{
              borderColor: "divider",
              color: "text.secondary",
              textTransform: "none",
              maxWidth: "100%",
              whiteSpace: "normal",
              overflowWrap: "anywhere",
              textAlign: "start"
            }}
          >
            {resetLabel ?? t("components.filterBar.reset")}
          </Button>
        )}
        {detailsContainer === undefined ? details : detailsContainer && createPortal(details, detailsContainer)}
      </Stack>

      <Box component="span" role="status" aria-live="polite" aria-atomic="true" sx={visuallyHidden}>
        {!isLoading && announcedCount !== undefined
          ? t("components.filterBar.resultCount", { count: announcedCount })
          : ""}
      </Box>
    </Box>
  );
}
