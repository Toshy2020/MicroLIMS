import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import {
  Box,
  Button,
  Chip,
  Collapse,
  IconButton,
  InputAdornment,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import ClearIcon from "@mui/icons-material/Clear";
import RefreshIcon from "@mui/icons-material/Refresh";
import FilterListIcon from "@mui/icons-material/FilterList";
import FilterAltOffOutlinedIcon from "@mui/icons-material/FilterAltOffOutlined";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { visuallyHidden } from "@mui/utils";
import { useTranslation } from "../../i18n";

const SEARCH_DEBOUNCE_MS = 250;
const ANNOUNCE_SETTLE_MS = 400;

export interface FilterChip {
  key: string;
  label: string;
  onRemove: () => void;
  ariaLabel?: string;
}

export interface MoreFiltersConfig {
  content: ReactNode;
  activeCount?: number;
  label?: string;
  defaultOpen?: boolean;
}

export interface FilterBarProps {
  search: string;
  onSearch: (value: string) => void;
  placeholder?: string;
  // Optional accessible name for the search input when it differs from the placeholder.
  searchAriaLabel?: string;
  // Accessible name for the role="search" landmark.
  label?: string;
  // Extra filter controls (selects, toggles) rendered after the search box.
  children?: ReactNode;
  resultCount?: number;
  // True while results are loading; suppresses live-region result announcements while in flight.
  loading?: boolean;
  onRefresh?: () => void;
  // Disables the refresh button while a load is in flight.
  refreshing?: boolean;
  // Active filter chips removable by keyboard; focus moves to the next chip or the search input.
  chips?: FilterChip[];
  // Expandable inline section for secondary filters. Escape closes it and returns focus to the button.
  moreFilters?: MoreFiltersConfig;
  // Shown only when something is active (or when resetVisible is explicitly true).
  onReset?: () => void;
  resetVisible?: boolean;
  resetLabel?: string;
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
  chips,
  moreFilters,
  onReset,
  resetVisible,
  resetLabel
}: FilterBarProps) {
  const { t } = useTranslation();
  const searchPlaceholder = placeholder ?? t("components.filterBar.defaultPlaceholder");
  const landmarkLabel = label ?? t("components.filterBar.searchRegion", { defaultValue: "Search and filter" });
  const morePanelId = useId();
  const isLoading = Boolean(loading || refreshing);

  // Local text so typing is instant; the parent only sees the debounced value (or Enter immediately).
  const [text, setText] = useState(search);
  const textRef = useRef(text);
  textRef.current = text;

  const onSearchRef = useRef(onSearch);
  useEffect(() => { onSearchRef.current = onSearch; });

  // Track pending debounce timer and recently emitted values so stale/late props never overwrite typing.
  const pendingTimerRef = useRef<number | null>(null);
  const prevSearchRef = useRef(search);
  const emittedValuesRef = useRef<Set<string>>(new Set());

  const cancelPending = () => {
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
  };

  useEffect(() => () => cancelPending(), []);

  // Follow genuine external changes (e.g. parent reset or URL navigation),
  // but NEVER overwrite text the user is currently typing or echo an older emitted value.
  useEffect(() => {
    if (search === prevSearchRef.current) return;
    prevSearchRef.current = search;

    if (search === textRef.current) {
      emittedValuesRef.current.clear();
      return;
    }

    if (pendingTimerRef.current !== null || emittedValuesRef.current.has(search)) {
      return;
    }

    emittedValuesRef.current.clear();
    setText(search);
  }, [search]);

  const scheduleEmit = (value: string) => {
    cancelPending();
    pendingTimerRef.current = window.setTimeout(() => {
      pendingTimerRef.current = null;
      emittedValuesRef.current.add(value);
      onSearchRef.current(value);
    }, SEARCH_DEBOUNCE_MS);
  };

  const emitNow = (value: string) => {
    cancelPending();
    emittedValuesRef.current.add(value);
    onSearchRef.current(value);
  };

  const handleInputChange = (value: string) => {
    setText(value);
    if (value === search && pendingTimerRef.current === null) return;
    scheduleEmit(value);
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      emitNow(textRef.current);
    }
  };

  const clear = () => {
    setText("");
    emitNow("");
    searchInputRef.current?.focus();
  };

  const handleReset = () => {
    cancelPending();
    emittedValuesRef.current.clear();
    setText("");
    onReset?.();
    searchInputRef.current?.focus();
  };

  // More filters toggle & focus management.
  const [moreOpen, setMoreOpen] = useState(Boolean(moreFilters?.defaultOpen));
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const chipRefs = useRef<(HTMLDivElement | null)[]>([]);
  const pendingChipFocusRef = useRef<number | null>(null);

  const handleMorePanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && moreOpen) {
      e.stopPropagation();
      setMoreOpen(false);
      moreButtonRef.current?.focus();
    }
  };

  const handleRemoveChip = (index: number, chip: FilterChip) => {
    const remaining = (chips?.length ?? 0) - 1;
    pendingChipFocusRef.current = remaining > 0 ? Math.min(index, remaining - 1) : -1;
    chip.onRemove();
  };

  // Move focus to the next chip (or previous if last), or back to the search input when none remain.
  const chipCount = chips?.length ?? 0;
  useEffect(() => {
    const target = pendingChipFocusRef.current;
    if (target === null) return;
    pendingChipFocusRef.current = null;
    if (target === -1 || chipCount === 0) {
      searchInputRef.current?.focus();
    } else {
      const clamped = Math.min(target, chipCount - 1);
      chipRefs.current[clamped]?.focus();
    }
  }, [chipCount]);

  // Settle the polite live-region announcement so rapid typing/loading doesn't spam screen readers.
  const [announcedCount, setAnnouncedCount] = useState<number | undefined>(
    isLoading ? undefined : resultCount
  );
  useEffect(() => {
    if (isLoading || resultCount === undefined) {
      return;
    }
    const id = window.setTimeout(() => setAnnouncedCount(resultCount), ANNOUNCE_SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [resultCount, isLoading]);

  const hiddenActiveCount = moreFilters?.activeCount ?? 0;
  const hasActiveChips = Boolean(chips && chips.length > 0);
  const isActive =
    resetVisible !== undefined
      ? resetVisible
      : Boolean(text || search || hasActiveChips || hiddenActiveCount > 0);

  const moreButtonText =
    moreFilters?.label ??
    (hiddenActiveCount > 0
      ? t("components.filterBar.moreFiltersCount", { count: hiddenActiveCount, defaultValue: `More filters (${hiddenActiveCount})` })
      : t("components.filterBar.moreFilters", { defaultValue: "More filters" }));

  return (
    <Paper role="search" aria-label={landmarkLabel} sx={{ p: 2, minWidth: 0 }}>
      {/* useFlexGap: spacing by gap, not child margins - with margins a
          control that wrapped to a new line kept its left margin and sat
          indented under the search box. */}
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
        <TextField
          size="small"
          value={text}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleInputKeyDown}
          placeholder={searchPlaceholder}
          inputRef={searchInputRef}
          sx={{ minWidth: { xs: 0, sm: 260 }, width: { xs: "100%", sm: "auto" }, maxWidth: "100%" }}
          slotProps={{
            htmlInput: { "aria-label": searchAriaLabel ?? searchPlaceholder },
            input: {
              startAdornment: (
                <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>
              ),
              endAdornment: text ? (
                <InputAdornment position="end">
                  <IconButton size="small" aria-label={t("components.filterBar.clearSearch")} onClick={clear} edge="end"><ClearIcon fontSize="small" /></IconButton>
                </InputAdornment>
              ) : undefined
            }
          }}
        />
        {children}
        {moreFilters && (
          <Button
            ref={moreButtonRef}
            size="small"
            variant={moreOpen || hiddenActiveCount > 0 ? "contained" : "outlined"}
            color={hiddenActiveCount > 0 ? "primary" : "inherit"}
            aria-expanded={moreOpen}
            aria-controls={morePanelId}
            startIcon={<FilterListIcon fontSize="small" />}
            endIcon={moreOpen ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
            onClick={() => setMoreOpen((prev) => !prev)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && moreOpen) {
                e.stopPropagation();
                setMoreOpen(false);
              }
            }}
            sx={{ textTransform: "none", whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: "100%" }}
          >
            {moreButtonText}
          </Button>
        )}
        {onReset && isActive && (
          <Button
            size="small"
            variant="outlined"
            onClick={handleReset}
            startIcon={<FilterAltOffOutlinedIcon fontSize="small" />}
            sx={{ borderColor: "divider", color: "text.secondary", textTransform: "none", maxWidth: "100%" }}
          >
            {resetLabel ?? t("components.filterBar.reset", { defaultValue: "Reset" })}
          </Button>
        )}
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
      </Stack>

      {/* Polite live region for settled result count; silent while loading. */}
      {resultCount !== undefined && (
        <Box component="span" role="status" aria-live="polite" aria-atomic="true" sx={visuallyHidden}>
          {!isLoading && announcedCount !== undefined
            ? t("components.filterBar.resultCount", { count: announcedCount })
            : ""}
        </Box>
      )}

      {moreFilters && (
        <Collapse in={moreOpen} unmountOnExit>
          <Box
            id={morePanelId}
            onKeyDown={handleMorePanelKeyDown}
            sx={{
              mt: 1.5,
              pt: 1.5,
              borderTop: 1,
              borderColor: "divider",
              display: "flex",
              flexWrap: "wrap",
              gap: 1.5,
              alignItems: "center",
              minWidth: 0
            }}
          >
            {moreFilters.content}
          </Box>
        </Collapse>
      )}

      {chips && chips.length > 0 && (
        <Stack
          direction="row"
          spacing={1}
          useFlexGap
          sx={{ mt: 1.5, flexWrap: "wrap", alignItems: "center", minWidth: 0 }}
        >
          {chips.map((chip, index) => (
            <Chip
              key={chip.key}
              ref={(el) => { chipRefs.current[index] = el; }}
              size="small"
              variant="outlined"
              label={chip.label}
              onDelete={() => handleRemoveChip(index, chip)}
              aria-label={
                chip.ariaLabel ??
                t("components.filterBar.removeFilter", { label: chip.label, defaultValue: `Remove filter: ${chip.label}` })
              }
              sx={{
                maxWidth: "100%",
                height: "auto",
                minHeight: 28,
                "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere", py: 0.25 }
              }}
            />
          ))}
        </Stack>
      )}
    </Paper>
  );
}
