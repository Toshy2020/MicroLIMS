import { Box, Skeleton, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { EQUIPMENT_USE_STATUSES, type EquipmentItem, type EquipmentKpiFilter } from "../types/equipmentTypes";

interface Props {
  items: EquipmentItem[];
  activeFilter: EquipmentKpiFilter;
  onFilterSelect: (filter: EquipmentKpiFilter) => void;
  loading?: boolean;
}

// One row of counts that filter the list, by the server's use status. The words carry the meaning.
export function EquipmentStatusStrip({ items, activeFilter, onFilterSelect, loading }: Props) {
  const { t } = useTranslation("inventory");
  if (loading) return <Skeleton variant="rounded" height={36} sx={{ maxWidth: 640 }} />;
  const entries: EquipmentKpiFilter[] = ["all", ...EQUIPMENT_USE_STATUSES];
  return (
    <Box sx={{ overflowX: "auto", maxWidth: "100%" }}>
      <ToggleButtonGroup
        size="small"
        exclusive
        value={activeFilter}
        aria-label={t("equipment.strip.label")}
        // Pressing the active count again clears it.
        onChange={(_, next: EquipmentKpiFilter | null) => onFilterSelect(next ?? "all")}
        sx={{ bgcolor: "background.paper", "& .MuiToggleButton-root.Mui-selected": { fontWeight: 700, color: "primary.main" } }}
      >
        {entries.map((entry) => (
          <ToggleButton key={entry} value={entry} sx={{ textTransform: "none", whiteSpace: "nowrap", minHeight: 32, px: 1.75 }}>
            {entry === "all" ? t("equipment.strip.all") : t(`equipment.useStatus.${entry}`)}{" "}
            <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>
              {entry === "all" ? items.length : items.filter((e) => e.useStatus === entry).length}
            </Box>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </Box>
  );
}
