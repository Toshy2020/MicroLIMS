import { useEffect, useMemo, useState } from "react";
import { Select, MenuItem, FormControl, InputLabel, Button, Divider } from "@mui/material";
import RotateLeftIcon from "@mui/icons-material/RotateLeft";
import { useTranslation } from "../../../../i18n";
import { MaterialItem, MaterialFilterState, MaterialType, MATERIAL_TYPE_LABELS, LEGACY_MATERIAL_TYPES } from "../types/materialTypes";
import { MaterialService } from "../services/MaterialService";
import { FilterBar } from "../../../../components/lab";

export const MATERIAL_TYPE_OPTIONS: { label: string; value: MaterialType }[] = [
  { label: "Dehydrated Media", value: "DehydratedMedia" },
  { label: "Lyophilized Microorganism", value: "LyophilizedMicroorganism" },
  { label: "Supplement", value: "Supplement" },
  { label: "Antibiotic Disc", value: "AntibioticDisc" },
  { label: "Identification Kit", value: "IdentificationKit" },
  { label: "Identification Reagent", value: "IdentificationReagent" },
  { label: "Chemical", value: "Chemical" },
  { label: "Indicator", value: "Indicator" },
  { label: "Reference Buffer", value: "ReferenceBuffer" },
  { label: "Disposable Tool", value: "DisposableTool" },
  { label: "Other", value: "Other" },
  { label: "Reference Standard", value: "ReferenceStandard" },
  { label: "Working Standard", value: "WorkingStandard" },
  { label: "Primary Standard", value: "PrimaryStandard" }
];

interface MaterialFilterBarProps {
  items: MaterialItem[];
  filters: MaterialFilterState;
  onFilterChange: (newFilters: MaterialFilterState) => void;
  onReset: () => void;
  // True when a filter outside this bar (the KPI shortcut) is active, so Reset stays reachable.
  extraActive?: boolean;
  resultCount?: number;
  onRefresh?: () => void;
  refreshing?: boolean;
  // The laboratories in view. The server answers for one laboratory at a time, so the lists are merged here.
  // Empty while they are still loading: nothing is asked until they are known.
  sectionIds?: readonly number[];
}

export function MaterialFilterBar({ items, filters, onFilterChange, onReset, extraActive, resultCount, onRefresh, refreshing, sectionIds }: MaterialFilterBarProps) {
  const { t } = useTranslation("inventory");
  const [typeOptionsData, setTypeOptionsData] = useState<{
    builtIn: MaterialType[];
    custom: string[];
  } | null>(null);

  const sectionKey = sectionIds?.join(",");
  useEffect(() => {
    if (sectionKey === "") return;
    let canceled = false;
    const ids = sectionKey ? sectionKey.split(",").map(Number) : [undefined];
    Promise.all(ids.map((id) => MaterialService.getTypeOptions(id)))
      .then((lists) => {
        const answers = lists.filter(Boolean);
        const data = answers.length
          ? {
              builtIn: Array.from(new Set(answers.flatMap((l) => l.builtIn))),
              custom: Array.from(new Set(answers.flatMap((l) => l.custom)))
            }
          : null;
        if (!canceled && data) {
          setTypeOptionsData(data);
        }
      })
      .catch(() => {
        if (!canceled) {
          setTypeOptionsData(null);
        }
      });
    return () => {
      canceled = true;
    };
  }, [sectionKey]);

  const typeOptions = useMemo(() => {
    if (typeOptionsData) {
      return typeOptionsData.builtIn.map((bt) => ({
        value: bt,
        label: bt === "Other" ? "Other material" : MATERIAL_TYPE_LABELS[bt] ?? MATERIAL_TYPE_OPTIONS.find((o) => o.value === bt)?.label ?? bt
      }));
    }
    return MATERIAL_TYPE_OPTIONS.filter((o) => !LEGACY_MATERIAL_TYPES.includes(o.value));
  }, [typeOptionsData]);

  // Types the server no longer offers for new lots (supplements, discs, ...) stay filterable
  // while lots received under them are still in stock.
  const legacyTypes = useMemo(
    () => LEGACY_MATERIAL_TYPES.filter((lt) => items.some((i) => i.materialType === lt)),
    [items]
  );

  // Categories of the Other materials in stock.
  const categoryOptions = useMemo(() => {
    const byId = new Map<number, string>();
    items.forEach((i) => {
      if (i.materialCategoryId != null && i.categoryName) byId.set(i.materialCategoryId, i.categoryName);
    });
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);

  // Extract unique dynamic dropdown options from current dataset + section options
  const customTypes = useMemo(() => {
    const set = new Set<string>();
    if (typeOptionsData?.custom) {
      typeOptionsData.custom.forEach((ct) => {
        if (ct?.trim()) set.add(ct.trim());
      });
    }
    items.forEach((i) => {
      if (i.customType?.trim()) set.add(i.customType.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [typeOptionsData, items]);

  const manufacturers = useMemo(() => {
    const set = new Set<string>();
    items.forEach((i) => {
      if (i.manufacturerName?.trim()) set.add(i.manufacturerName.trim());
    });
    return Array.from(set).sort();
  }, [items]);

  const locations = useMemo(() => {
    const set = new Set<string>();
    items.forEach((i) => {
      if (i.location?.trim()) set.add(i.location.trim());
    });
    return Array.from(set).sort();
  }, [items]);

  const updateField = (field: keyof MaterialFilterState, value: string) => {
    onFilterChange({ ...filters, [field]: value });
  };

  const hasActiveFilters = Object.values(filters).some((v) => v !== "");

  return (
    <FilterBar
      search={filters.search}
      onSearch={(value) => updateField("search", value)}
      placeholder={t("materials.filter.placeholder")}
      resultCount={resultCount}
      onRefresh={onRefresh}
      refreshing={refreshing}
    >
      <FormControl size="small" sx={{ minWidth: 150 }}>
        <InputLabel id="material-type-filter-label">{t("materials.filter.type")}</InputLabel>
        <Select
          labelId="material-type-filter-label"
          label={t("materials.filter.type")}
          value={filters.materialType}
          onChange={(e) => updateField("materialType", e.target.value)}
        >
          <MenuItem value="">
            <em>{t("materials.filter.allTypes")}</em>
          </MenuItem>
          {typeOptions.map((opt) => (
            <MenuItem key={opt.value} value={opt.value}>
              {opt.value === "Other" && typeOptionsData ? t("types.OtherMaterial") : t(`types.${opt.value}`)}
            </MenuItem>
          ))}
          {legacyTypes.length > 0 && <Divider sx={{ my: 0.5 }} />}
          {legacyTypes.map((lt) => (
            <MenuItem key={lt} value={lt}>
              {t("materials.filter.earlierLots", { type: t(`types.${lt}`) })}
            </MenuItem>
          ))}
          {categoryOptions.length > 0 && <Divider sx={{ my: 0.5 }} />}
          {categoryOptions.map((c) => (
            <MenuItem key={`category:${c.id}`} value={`category:${c.id}`}>
              {t("materials.filter.category", { name: c.name })}
            </MenuItem>
          ))}
          {customTypes.length > 0 && <Divider sx={{ my: 0.5 }} />}
          {customTypes.map((ct) => (
            <MenuItem key={`custom:${ct}`} value={`custom:${ct}`}>
              {ct}
            </MenuItem>
          ))}
        </Select>
      </FormControl>

      <FormControl size="small" sx={{ minWidth: 160 }}>
        <InputLabel id="material-mfg-filter-label">{t("materials.filter.manufacturer")}</InputLabel>
        <Select
          labelId="material-mfg-filter-label"
          label={t("materials.filter.manufacturer")}
          value={filters.manufacturer}
          onChange={(e) => updateField("manufacturer", e.target.value)}
        >
          <MenuItem value="">
            <em>{t("materials.filter.allManufacturers")}</em>
          </MenuItem>
          {manufacturers.map((mfg) => (
            <MenuItem key={mfg} value={mfg}>
              {mfg}
            </MenuItem>
          ))}
        </Select>
      </FormControl>

      <FormControl size="small" sx={{ minWidth: 140 }}>
        <InputLabel id="material-loc-filter-label">{t("materials.filter.location")}</InputLabel>
        <Select
          labelId="material-loc-filter-label"
          label={t("materials.filter.location")}
          value={filters.location}
          onChange={(e) => updateField("location", e.target.value)}
        >
          <MenuItem value="">
            <em>{t("materials.filter.allLocations")}</em>
          </MenuItem>
          {locations.map((loc) => (
            <MenuItem key={loc} value={loc}>
              {loc}
            </MenuItem>
          ))}
        </Select>
      </FormControl>

      <FormControl size="small" sx={{ minWidth: 130 }}>
        <InputLabel id="material-status-filter-label">{t("materials.filter.status")}</InputLabel>
        <Select
          labelId="material-status-filter-label"
          label={t("materials.filter.status")}
          value={filters.status}
          onChange={(e) => updateField("status", e.target.value)}
        >
          <MenuItem value="">
            <em>{t("materials.filter.allStatuses")}</em>
          </MenuItem>
          <MenuItem value="InStock">{t("status.InStock")}</MenuItem>
          <MenuItem value="LowStock">{t("status.LowStock")}</MenuItem>
          <MenuItem value="Depleted">{t("status.Depleted")}</MenuItem>
          <MenuItem value="Expired">{t("status.Expired")}</MenuItem>
        </Select>
      </FormControl>

      <FormControl size="small" sx={{ minWidth: 150 }}>
        <InputLabel id="material-expiry-filter-label">{t("materials.filter.expiry")}</InputLabel>
        <Select
          labelId="material-expiry-filter-label"
          label={t("materials.filter.expiry")}
          value={filters.expiryRange}
          onChange={(e) => updateField("expiryRange", e.target.value)}
        >
          <MenuItem value="">
            <em>{t("materials.filter.allExpiry")}</em>
          </MenuItem>
          <MenuItem value="expiring_30">{t("materials.filter.expiring30")}</MenuItem>
          <MenuItem value="expiring_60">{t("materials.filter.expiring60")}</MenuItem>
          <MenuItem value="expired">{t("status.Expired")}</MenuItem>
          <MenuItem value="valid">{t("materials.filter.valid")}</MenuItem>
        </Select>
      </FormControl>

      {(hasActiveFilters || extraActive) && (
        <Button
          size="small"
          variant="outlined"
          onClick={onReset}
          startIcon={<RotateLeftIcon fontSize="small" />}
          sx={{ borderColor: "divider", color: "text.secondary" }}
        >
          {t("materials.filter.reset")}
        </Button>
      )}
    </FilterBar>
  );
}
