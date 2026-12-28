import { Box, Skeleton, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { matchesKpi } from "../materialStatus";
import { MaterialItem, MaterialKpiFilter } from "../types/materialTypes";

interface MaterialKpiCardsProps {
  items: MaterialItem[];
  activeFilter: MaterialKpiFilter;
  onFilterSelect: (filter: MaterialKpiFilter) => void;
  loading?: boolean;
}

// Used by the cryovial review table, whose rows carry no server answer for this. Stock lots do not
// use it: their tiles and filters read the server's fields.
export function isMaterialExpiringSoon(expiryDateStr: string | null, daysThreshold: number = 30): boolean {
  if (!expiryDateStr) return false;
  const expiry = new Date(expiryDateStr);
  const now = new Date();
  const diffTime = expiry.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  return diffDays <= daysThreshold;
}

// One row of counts that filter the list. The words carry the meaning; the pressed one is filled and bold.
export function MaterialKpiCards({ items, activeFilter, onFilterSelect, loading }: MaterialKpiCardsProps) {
  const { t } = useTranslation("inventory");
  const entries: { id: MaterialKpiFilter; label: string }[] = [
    { id: "all", label: t("materials.kpi.total") },
    { id: "ready", label: t("materials.kpi.ready") },
    { id: "waiting", label: t("materials.kpi.waiting") },
    { id: "low", label: t("status.LowStock") },
    { id: "expiring_soon", label: t("materials.kpi.expiringSoon") },
    { id: "cannot_use", label: t("materials.kpi.cannotUse") }
  ];

  if (loading) return <Skeleton variant="rounded" height={36} sx={{ maxWidth: 640 }} />;

  return (
    <Box sx={{ overflowX: "auto", maxWidth: "100%" }}>
      <ToggleButtonGroup
        size="small"
        exclusive
        value={activeFilter}
        aria-label={t("materials.kpi.label")}
        // Pressing the active count again clears it.
        onChange={(_, next: MaterialKpiFilter | null) => onFilterSelect(next ?? "all")}
        sx={{ bgcolor: "background.paper", "& .MuiToggleButton-root.Mui-selected": { fontWeight: 700, color: "primary.main" } }}
      >
        {entries.map((entry) => (
          <ToggleButton key={entry.id} value={entry.id} sx={{ textTransform: "none", whiteSpace: "nowrap", minHeight: 32, px: 1.75 }}>
            {entry.label}{" "}
            <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>
              {items.filter((m) => matchesKpi(m, entry.id)).length}
            </Box>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </Box>
  );
}
