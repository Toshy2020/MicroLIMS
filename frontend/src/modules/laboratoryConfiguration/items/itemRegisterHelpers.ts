import { collapseGrades } from "../specifications/services/gradeGroups";
import type { SpecificationDto } from "../specifications/services/SpecificationService";
import type { Item } from "./services/ItemService";

export const ITEM_ALLOWED_CATEGORIES = ["FinishedProduct", "RawMaterial", "PackagingMaterial"] as const;
export const ITEM_RECORD_TABS = [
  "overview",
  "tests",
  "specifications",
  "records",
  "documents",
  "preparation",
  "audit"
] as const;
export type ItemRecordTab = (typeof ITEM_RECORD_TABS)[number];

export type ItemStatusTab = "all" | "active" | "frozen";

export function parseItemStatusTab(raw: string | null | undefined): ItemStatusTab {
  return raw === "active" || raw === "frozen" ? raw : "all";
}

export function matchesItemStatusTab(item: Item, tab: ItemStatusTab): boolean {
  if (tab === "active") return item.isActive;
  if (tab === "frozen") return !item.isActive;
  return true;
}

export function parseItemRecordTab(raw: string | null | undefined): ItemRecordTab {
  if (raw === "history") return "audit";
  return ITEM_RECORD_TABS.find((t) => t === raw) ?? "overview";
}

export function isLegacyItemCategory(category: string): boolean {
  return !(ITEM_ALLOWED_CATEGORIES as readonly string[]).includes(category);
}

export function apiErrorMessage(e: unknown, fallback: string): string {
  return (e as { response?: { data?: { message?: string } } } | null | undefined)?.response?.data?.message ?? fallback;
}

// One limit used by several grades counts once, as on the Specifications tab.
export function countItemLimits(item: Item): number {
  return collapseGrades((item.specifications ?? []) as SpecificationDto[]).length;
}
