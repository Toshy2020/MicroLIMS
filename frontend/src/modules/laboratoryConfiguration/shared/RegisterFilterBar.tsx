import { useState } from "react";
import { Box, Button, Collapse, IconButton, InputAdornment, MenuItem, Select, Stack, TextField, Tooltip, Typography, useMediaQuery, useTheme } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import RefreshIcon from "@mui/icons-material/Refresh";
import FilterAltOffOutlinedIcon from "@mui/icons-material/FilterAltOffOutlined";
import FilterListIcon from "@mui/icons-material/FilterList";
import { useTranslation } from "../../../i18n";
import { useRegisterTableTools, type RegisterTableRef } from "./useRegisterTableTools";

export interface RegisterFilterSelect {
  // Accessible name of the list, also the word before the chosen value.
  label: string;
  value: string;
  allLabel: string;
  // What the closed list reads while nothing is chosen, instead of "name: all".
  emptyLabel?: string;
  options: { value: string; label: string; disabled?: boolean }[];
  onChange: (value: string) => void;
}

interface Props {
  search: string;
  onSearch: (value: string) => void;
  searchLabel: string;
  selects?: RegisterFilterSelect[];
  // Unknown while nothing is loaded: no count is shown then.
  resultCount: number | null;
  onRefresh: () => void;
  refreshing?: boolean;
  // Offered only while something is filtered.
  onReset?: () => void;
  // Saved views and columns of the register below.
  table?: RegisterTableRef;
  // Phones: say how many of the lists behind "Filters" are set.
  countOnFilters?: boolean;
}

// The one filter bar of the laboratory configuration registers. On a phone the
// lists sit behind "Filters" and every target is at least 44 px.
export function RegisterFilterBar({ search, onSearch, searchLabel, selects = [], resultCount, onRefresh, refreshing, onReset, table, countOnFilters }: Props) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [open, setOpen] = useState(false);
  const target = isPhone ? 44 : undefined;
  const tools = useRegisterTableTools(table, isPhone);

  const searchField = (
    <TextField
      size="small"
      fullWidth={isPhone}
      value={search}
      onChange={(e) => onSearch(e.target.value)}
      placeholder={searchLabel}
      sx={isPhone ? undefined : { minWidth: 240 }}
      slotProps={{
        htmlInput: { "aria-label": searchLabel },
        input: {
          startAdornment: (
            <InputAdornment position="start">
              <SearchIcon fontSize="small" color="action" />
            </InputAdornment>
          ),
          sx: { minHeight: target }
        }
      }}
    />
  );

  const lists = selects.map((select) => (
    <Select
      key={select.label}
      size="small"
      displayEmpty
      value={select.value}
      onChange={(e) => select.onChange(e.target.value)}
      SelectDisplayProps={{ "aria-label": select.label }}
      sx={{ minWidth: isPhone ? "100%" : 170, minHeight: target }}
      renderValue={(value) =>
        value === "" && select.emptyLabel
          ? select.emptyLabel
          : t("register.filterValue", { name: select.label, value: select.options.find((o) => o.value === value)?.label ?? select.allLabel })
      }
    >
      <MenuItem value="" sx={{ minHeight: target }}>{select.allLabel}</MenuItem>
      {select.options.map((o) => (
        <MenuItem key={o.value} value={o.value} disabled={o.disabled} sx={{ minHeight: target }}>{o.label}</MenuItem>
      ))}
    </Select>
  ));

  const count = (
    <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
      <Typography component="span" role="status" sx={{ fontSize: 13, color: "text.secondary", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
        {resultCount === null ? "" : t("register.resultCount", { count: resultCount })}
      </Typography>
      <Tooltip title={t("register.refresh")}>
        <span>
          <IconButton size="small" aria-label={t("register.refresh")} onClick={onRefresh} disabled={refreshing} sx={{ minWidth: target, minHeight: target }}>
            <RefreshIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
    </Stack>
  );

  const reset = onReset && (
    <Button variant="outlined" size="small" onClick={onReset} startIcon={<FilterAltOffOutlinedIcon fontSize="small" />}
      sx={{ minHeight: target, borderColor: "divider", color: "text.secondary", whiteSpace: "nowrap" }}>
      {t("register.reset")}
    </Button>
  );

  if (isPhone) {
    return (
      <Stack spacing={1.25} sx={{ width: "100%" }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          {searchField}
          {(selects.length > 0 || table) && (
            <Button
              variant={open || selects.some((s) => s.value) ? "contained" : "outlined"}
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              startIcon={<FilterListIcon fontSize="small" />}
              sx={{ minHeight: 44, whiteSpace: "nowrap", flexShrink: 0 }}
            >
              {countOnFilters ? `${t("register.filters")} (${selects.filter((s) => s.value).length})` : t("register.filters")}
            </Button>
          )}
        </Stack>
        <Collapse in={open} unmountOnExit>
          <Stack spacing={1} sx={{ pt: 0.5 }}>{lists}{reset}{tools.panel}</Stack>
        </Collapse>
        {count}
        {tools.notices}
      </Stack>
    );
  }

  return (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5, flexWrap: "wrap", width: "100%" }}>
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", flex: 1 }}>
        {searchField}
        {lists}
        {count}
        {reset}
      </Stack>
      {tools.end}
    </Box>
  );
}
