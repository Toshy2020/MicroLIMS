import { useMemo } from "react";
import { Box, Select, MenuItem } from "@mui/material";
import { FilterBar } from "../../../../components/lab";
import { useTranslation } from "../../../../i18n";

interface ItemFilterBarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  categoryFilter: string;
  onCategoryChange: (value: string) => void;
  statusFilter: string;
  onStatusChange: (value: string) => void;
  onReset: () => void;
}

const CATEGORY_VALUES = ["ALL", "FinishedProduct", "RawMaterial", "PackagingMaterial"] as const;
const STATUS_VALUES = ["ALL", "Active", "Frozen"] as const;

export function ItemFilterBar({
  searchQuery,
  onSearchChange,
  categoryFilter,
  onCategoryChange,
  statusFilter,
  onStatusChange,
  onReset,
}: ItemFilterBarProps) {
  const { t } = useTranslation("labConfig");
  const isFiltered = searchQuery !== "" || categoryFilter !== "ALL" || statusFilter !== "ALL";

  const categories = useMemo(
    () =>
      CATEGORY_VALUES.map((value) => ({
        value,
        label: value === "ALL" ? t("items.categories.all") : t(`items.categories.${value}`),
      })),
    [t]
  );

  const statuses = useMemo(
    () =>
      STATUS_VALUES.map((value) => ({
        value,
        label: value === "ALL" ? t("items.statuses.all") : t(`items.statuses.${value}`),
      })),
    [t]
  );

  return (
    <Box sx={{ mb: 2.5 }}>
      <FilterBar
        label={t("items.filterBar.searchAriaLabel")}
        searchAriaLabel={t("items.filterBar.searchAriaLabel")}
        search={searchQuery}
        onSearch={onSearchChange}
        placeholder={t("items.filterBar.searchPlaceholder")}
        onReset={onReset}
        resetVisible={isFiltered}
        resetLabel={t("items.filterBar.reset")}
      >
        <Select
          size="small"
          value={categoryFilter}
          onChange={(e) => onCategoryChange(e.target.value)}
          inputProps={{ "aria-label": t("items.filterBar.categoryAriaLabel") }}
          sx={{ minWidth: 180, width: { xs: "100%", sm: "auto" }, maxWidth: "100%" }}
        >
          {categories.map((c) => (
            <MenuItem key={c.value} value={c.value}>
              {c.label}
            </MenuItem>
          ))}
        </Select>

        <Select
          size="small"
          value={statusFilter}
          onChange={(e) => onStatusChange(e.target.value)}
          inputProps={{ "aria-label": t("items.filterBar.statusAriaLabel") }}
          sx={{ minWidth: 150, width: { xs: "100%", sm: "auto" }, maxWidth: "100%" }}
        >
          {statuses.map((s) => (
            <MenuItem key={s.value} value={s.value}>
              {s.label}
            </MenuItem>
          ))}
        </Select>
      </FilterBar>
    </Box>
  );
}
