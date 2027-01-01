import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Box, Button, FormControl, InputLabel, MenuItem, Select, useMediaQuery, useTheme } from "@mui/material";
import FilterListIcon from "@mui/icons-material/FilterList";
import type { EquipmentFilterState, EquipmentItem } from "../types/equipmentTypes";
import { FilterBar } from "../../../../components/lab";
import { useTranslation } from "../../../../i18n";

type DropdownField = "instrumentType" | "location" | "calibrationRange" | "inUse";

interface EquipmentFilterBarProps {
  items: EquipmentItem[];
  filters: EquipmentFilterState;
  onFilterChange: (newFilters: EquipmentFilterState) => void;
  onReset: () => void;
  // True when a filter outside this bar (the status strip) is active, so Reset stays reachable.
  extraActive?: boolean;
  resultCount?: number;
  onRefresh?: () => void;
  refreshing?: boolean;
  // The "In use" filter needs the server's in-use list; without it the choice is off.
  inUseUnavailable?: boolean;
  // Phones only: the laboratory chooser, the status strip and the table's own controls.
  phone?: { lab: ReactNode; strip: ReactNode; detailsSlot: HTMLElement | null; slots: ReactNode };
}

export function EquipmentFilterBar({
  items, filters, onFilterChange, onReset, extraActive, resultCount, onRefresh, refreshing, inUseUnavailable, phone
}: EquipmentFilterBarProps) {
  const { t } = useTranslation("inventory");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [filtersOpen, setFiltersOpen] = useState(false);

  const instrumentTypes = useMemo(
    () => Array.from(new Set(items.map((i) => i.instrumentType?.trim()).filter((v): v is string => Boolean(v)))).sort(),
    [items]
  );
  const locations = useMemo(
    () => Array.from(new Set(items.map((i) => i.location?.trim()).filter((v): v is string => Boolean(v)))).sort(),
    [items]
  );

  const updateField = (field: keyof EquipmentFilterState, value: string) => {
    onFilterChange({ ...filters, [field]: value });
  };

  const hasActiveFilters = Object.values(filters).some((v) => v !== "");
  const activeDropdowns = Object.entries(filters).filter(([name, value]) => name !== "search" && value !== "").length;

  // Built outside the markup: the field names and option values are codes, not text on screen.
  const dropdowns: { field: DropdownField; label: string; all: string; options: { value: string; label: string }[]; disabled?: boolean }[] = [
    {
      field: "instrumentType", label: t("equipment.filters.instrumentType"), all: t("equipment.filters.allTypes"),
      options: instrumentTypes.map((v) => ({ value: v, label: v }))
    },
    {
      field: "location", label: t("equipment.filters.location"), all: t("equipment.filters.allLocations"),
      options: locations.map((v) => ({ value: v, label: v }))
    },
    {
      field: "calibrationRange", label: t("equipment.filters.calibrationDue"), all: t("equipment.filters.allCalibration"),
      options: [
        { value: "overdue", label: t("equipment.filters.overdue") },
        { value: "due_30", label: t("equipment.filters.due30") },
        { value: "due_60", label: t("equipment.filters.due60") },
        { value: "valid", label: t("equipment.filters.valid") }
      ]
    },
    {
      field: "inUse", label: t("equipment.filters.inUse"), all: t("equipment.filters.allInUse"), disabled: inUseUnavailable,
      options: [
        { value: "in_use", label: t("equipment.filters.somethingInside") },
        { value: "none", label: t("equipment.filters.nothingInside") }
      ]
    }
  ];

  const selects = dropdowns.map(({ field, label, all, options, disabled }) => (
    <FormControl key={field} size="small" sx={{ minWidth: 130, maxWidth: "100%" }} disabled={disabled}>
      <InputLabel id={`equip-${field}-filter-label`}>{label}</InputLabel>
      <Select
        labelId={`equip-${field}-filter-label`}
        label={label}
        value={filters[field]}
        onChange={(e) => updateField(field, e.target.value)}
      >
        <MenuItem value="">
          <em>{all}</em>
        </MenuItem>
        {options.map((o) => (
          <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>
        ))}
      </Select>
    </FormControl>
  ));

  return (
    <FilterBar
      embedded
      label={t("equipment.page.title")}
      search={filters.search}
      onSearch={(value) => updateField("search", value)}
      placeholder={t("equipment.filters.searchPlaceholder")}
      resultCount={resultCount}
      onRefresh={onRefresh}
      refreshing={refreshing}
      onReset={onReset}
      resetVisible={hasActiveFilters || Boolean(extraActive)}
      resetLabel={t("equipment.filters.reset")}
      detailsContainer={isPhone ? phone?.detailsSlot ?? null : undefined}
    >
      {!isPhone && selects}
      {isPhone && (
        <>
          <Button
            size="small"
            variant="outlined"
            startIcon={<FilterListIcon fontSize="small" />}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            {activeDropdowns > 0 ? t("equipment.filters.toggleCount", { count: activeDropdowns }) : t("equipment.filters.toggle")}
          </Button>
          {filtersOpen && (
            <Box role="group" aria-label={t("equipment.filters.toggle")} sx={{ flexBasis: "100%", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1.5 }}>
              {phone?.lab}
              {selects}
              {phone?.slots}
            </Box>
          )}
          <Box sx={{ flexBasis: "100%", minWidth: 0 }}>{phone?.strip}</Box>
        </>
      )}
    </FilterBar>
  );
}
