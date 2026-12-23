import { useTranslation } from "../../../../i18n";
import { KpiStrip } from "../../../../components/lab";
import type { SummaryTile } from "../../../../components/configHierarchy/SummaryTiles";
import { MaterialItem, MaterialKpiFilter } from "../types/materialTypes";

interface MaterialKpiCardsProps {
  items: MaterialItem[];
  activeFilter: MaterialKpiFilter;
  onFilterSelect: (filter: MaterialKpiFilter) => void;
  loading?: boolean;
}

export function isMaterialExpiringSoon(expiryDateStr: string | null, daysThreshold: number = 30): boolean {
  if (!expiryDateStr) return false;
  const expiry = new Date(expiryDateStr);
  const now = new Date();
  const diffTime = expiry.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  return diffDays <= daysThreshold;
}

export function isMaterialLowStock(item: MaterialItem): boolean {
  if (item.status === "Expired" || item.status === "Depleted") return false;
  if (item.quantityRemaining <= 0) return false;
  if (item.minimumStockLevel != null && item.minimumStockLevel > 0) {
    return item.quantityRemaining <= item.minimumStockLevel;
  }
  return false;
}

export function isMaterialOutOfStock(item: MaterialItem): boolean {
  return item.quantityRemaining <= 0 || item.status === "Depleted" || item.status === "Expired";
}

export function isMaterialInStock(item: MaterialItem): boolean {
  if (item.status === "Expired" || item.status === "Depleted") return false;
  if (item.quantityRemaining <= 0) return false;
  if (item.minimumStockLevel != null && item.minimumStockLevel > 0) {
    return item.quantityRemaining > item.minimumStockLevel;
  }
  return true;
}

export function MaterialKpiCards({ items, activeFilter, onFilterSelect, loading }: MaterialKpiCardsProps) {
  const { t } = useTranslation("inventory");
  // Clicking the active tile again clears the shortcut (except "all").
  const pick = (key: MaterialKpiFilter) => () => onFilterSelect(activeFilter === key && key !== "all" ? "all" : key);
  const label = (text: string, key: MaterialKpiFilter) => (activeFilter === key && key !== "all" ? t("materials.kpi.filtered", { label: text }) : text);

  const tiles: SummaryTile[] = [
    { id: "all", label: label(t("materials.kpi.total"), "all"), value: items.length, tone: "purple", onClick: pick("all") },
    { id: "in_stock", label: label(t("status.InStock"), "in_stock"), value: items.filter(isMaterialInStock).length, tone: "notDetected", onClick: pick("in_stock") },
    { id: "low_stock", label: label(t("status.LowStock"), "low_stock"), value: items.filter(isMaterialLowStock).length, tone: "inconclusive", onClick: pick("low_stock") },
    { id: "out_of_stock", label: label(t("materials.kpi.outOfStock"), "out_of_stock"), value: items.filter(isMaterialOutOfStock).length, tone: "detected", onClick: pick("out_of_stock") },
    { id: "expiring_soon", label: label(t("materials.kpi.expiringSoon"), "expiring_soon"), value: items.filter((m) => isMaterialExpiringSoon(m.expiryDate)).length, tone: "action", onClick: pick("expiring_soon") }
  ];

  return <KpiStrip tiles={tiles} loading={loading} />;
}
