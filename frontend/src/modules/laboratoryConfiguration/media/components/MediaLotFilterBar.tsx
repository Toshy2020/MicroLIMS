import { useState } from "react";
import { Box, Button, Collapse, IconButton, InputAdornment, MenuItem, Select, Stack, TextField, Tooltip, Typography, useMediaQuery, useTheme } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import RefreshIcon from "@mui/icons-material/Refresh";
import FilterAltOffOutlinedIcon from "@mui/icons-material/FilterAltOffOutlined";
import FilterListIcon from "@mui/icons-material/FilterList";
import { useTranslation } from "../../../../i18n";
import { useRegisterTableTools, type RegisterTableRef } from "../../shared/useRegisterTableTools";
import type { MaterialItem } from "../../../inventory/materials/types/materialTypes";

interface Props {
  search: string;
  onSearchChange: (v: string) => void;
  selectedMaterialId: string;
  onMaterialChange: (v: string) => void;
  materials: MaterialItem[];
  onResetFilters: () => void;
  hasActiveFilters: boolean;
  resultCount: number;
  onRefresh: () => void;
  refreshing?: boolean;
  // Saved views and columns of the register below.
  table?: RegisterTableRef;
}

export function MediaLotFilterBar({
  search,
  onSearchChange,
  selectedMaterialId,
  onMaterialChange,
  materials,
  onResetFilters,
  hasActiveFilters,
  resultCount,
  onRefresh,
  refreshing,
  table
}: Props) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const tools = useRegisterTableTools(table, isPhone);
  const materialSelectValue = materials.some((m) => String(m.id) === selectedMaterialId) ? selectedMaterialId : "";

  const materialSelect = (
    <Select
      size="small"
      displayEmpty
      value={materialSelectValue}
      onChange={(e) => onMaterialChange(e.target.value)}
      sx={{ minWidth: isPhone ? "100%" : 190, minHeight: isPhone ? 44 : 36 }}
      inputProps={{ "aria-label": t("media.lotFilterBar.materialAriaLabel") }}
      renderValue={(val) => {
        if (!val) {
          return t("media.lotsRegister.materialFilterLabel", { value: t("media.lotsRegister.allOption") });
        }
        const found = materials.find((m) => String(m.id) === val);
        return t("media.lotsRegister.materialFilterLabel", { value: found?.materialName ?? val });
      }}
    >
      <MenuItem value="">{t("media.lotFilterBar.allMaterials")}</MenuItem>
      {materials.map((m) => (
        <MenuItem key={m.id} value={String(m.id)}>
          {m.materialName}
        </MenuItem>
      ))}
    </Select>
  );

  if (isPhone) {
    return (
      <Stack spacing={1.25}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <TextField
            size="small"
            fullWidth
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t("media.lotsRegister.searchPlaceholder")}
            slotProps={{
              input: {
                "aria-label": t("media.lotsRegister.searchPlaceholder"),
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" color="action" />
                  </InputAdornment>
                ),
                sx: { minHeight: 44 }
              }
            }}
          />
          <Button
            variant={filtersOpen || selectedMaterialId ? "contained" : "outlined"}
            onClick={() => setFiltersOpen((o) => !o)}
            aria-expanded={filtersOpen}
            startIcon={<FilterListIcon fontSize="small" />}
            sx={{ minHeight: 44, whiteSpace: "nowrap", flexShrink: 0 }}
          >
            {t("media.lotsRegister.filtersButton")}
          </Button>
        </Stack>
        <Collapse in={filtersOpen}>
          <Stack spacing={1} sx={{ pt: 0.5 }}>
            {materialSelect}
            {hasActiveFilters && (
              <Button
                variant="outlined"
                onClick={onResetFilters}
                startIcon={<FilterAltOffOutlinedIcon fontSize="small" />}
                sx={{ minHeight: 44, borderColor: "divider", color: "text.secondary" }}
              >
                {t("media.lotFilterBar.resetFilters")}
              </Button>
            )}
            {tools.panel}
          </Stack>
        </Collapse>
        {tools.notices}
      </Stack>
    );
  }

  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 1.5,
        flexWrap: "wrap"
      }}
    >
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", flex: 1 }}>
        <TextField
          size="small"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={t("media.lotsRegister.searchPlaceholder")}
          sx={{ minWidth: 240 }}
          slotProps={{
            input: {
              "aria-label": t("media.lotsRegister.searchPlaceholder"),
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" color="action" />
                </InputAdornment>
              )
            }
          }}
        />
        {materialSelect}
        <Typography
          component="span"
          aria-live="polite"
          sx={{ fontSize: 13, color: "text.secondary", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
        >
          {t("media.lotsRegister.resultCount", { count: resultCount })}
        </Typography>
        <Tooltip title={t("media.lotsRegister.refreshAriaLabel")}>
          <span>
            <IconButton
              size="small"
              aria-label={t("media.lotsRegister.refreshAriaLabel")}
              onClick={onRefresh}
              disabled={refreshing}
            >
              <RefreshIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        {hasActiveFilters && (
          <Button
            size="small"
            variant="outlined"
            onClick={onResetFilters}
            startIcon={<FilterAltOffOutlinedIcon fontSize="small" />}
            sx={{ borderColor: "divider", color: "text.secondary", whiteSpace: "nowrap" }}
          >
            {t("media.lotFilterBar.resetFilters")}
          </Button>
        )}
      </Stack>
      {tools.end}
    </Box>
  );
}
